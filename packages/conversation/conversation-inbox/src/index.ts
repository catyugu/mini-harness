import { defineProjection } from '@mini-harness/session-projection';
import { transcriptMessage, transcriptNamespace } from '@mini-harness/session-transcript';
import type { SessionHistoryPosition } from '@mini-harness/session-log';
import type { Sessions } from '@mini-harness/sessions';
import {
  recordIn,
  type PluginRecord,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/session-log';
import {
  defaultMessageMode,
  messageModes,
  type MessageMode,
  type InboxEntry,
} from '@mini-harness/conversation-stream';

import { DomainError } from '@mini-harness/operation-error';
import type { ModelOptions } from '@mini-harness/llm';
import { presentationParts, type MessageOrigin } from '@mini-harness/input/shared';
import type { PreparedInput } from '@mini-harness/run-execution';

export interface InboxItem extends PreparedInput {
  id: string;
  mode: MessageMode;
  fingerprint?: string;
  revision?: { parentId: string | null; expectedLeafId: string | null };
}

type InboxEvent =
  | { type: 'enqueue'; item: InboxItem }
  | { type: 'pause' | 'resume' }
  | { type: 'cancel'; ids: string[] }
  | { type: 'retry'; id: string; options: ModelOptions }
  | { type: 'fail'; id: string; runId: string; reason: string };

export const inboxNamespace = 'runs/inbox';

export function inboxRecord<Event extends InboxEvent>(event: Event): PluginRecord<Event> {
  const record: PluginRecord<Event> = {
    type: 'plugin-record',
    namespace: inboxNamespace,
    category: 'execution',
    data: event,
  };
  if (event.type === 'enqueue') record.key = 'input:' + event.item.id;
  return record;
}

/** Original input on either side of the durable enqueue/delivery boundary. */
export function inputPresentation(entry: SessionEntry | undefined) {
  const event = recordIn<InboxEvent>(entry, inboxNamespace)?.data;
  if (event?.type !== 'enqueue') return transcriptMessage(entry)?.presentation;
  return queuedPresentation(event.item);
}

function queuedPresentation(item: InboxItem) {
  if (typeof item?.original?.userText !== 'string') throw new Error('Invalid queued input');
  return item.original;
}

export function failedSubmission(log: SessionLogReader, runId: string) {
  return [...inboxProjection(log).failures.values()].reverse().find((failure) => failure.runId === runId)
    ?.item;
}

class InboxProjection {
  readonly accepted = new Map<string, number>();
  readonly pending = new Map<string, InboxItem>();
  readonly failures = new Map<string, { item: InboxItem; runId: string; reason: string }>();
  paused = false;

  apply(entry: SessionEntry) {
    const event = recordIn<InboxEvent>(entry, inboxNamespace)?.data;
    switch (event?.type) {
      case 'enqueue': {
        const { item } = event;
        queuedPresentation(item);
        if (
          typeof item?.id !== 'string' ||
          !item.id ||
          !messageModes.includes(item.mode) ||
          typeof item.text !== 'string' ||
          (item.imageCount !== undefined &&
            (!Number.isSafeInteger(item.imageCount) || item.imageCount < 0)) ||
          !item.origin ||
          this.accepted.has(item.id)
        )
          throw new Error('Invalid queued input');
        if (item.origin.source === 'user') this.discardFollowups();
        this.accepted.set(item.id, Date.parse(entry.timestamp));
        this.pending.set(item.id, item);
        if (item.origin.source === 'user') this.paused = false;
        break;
      }
      case 'pause':
      case 'resume':
        this.paused = event.type === 'pause';
        if (this.paused) this.discardFollowups();
        break;
      case 'cancel':
        for (const id of event.ids) {
          this.pending.delete(id);
          this.failures.delete(id);
        }
        break;
      case 'retry': {
        const failed = this.failures.get(event.id);
        if (!failed) throw new Error('Inbox input has not failed');
        this.failures.delete(event.id);
        this.pending.set(event.id, { ...failed.item, ...event.options });
        this.paused = false;
        break;
      }
      case 'fail': {
        const item = this.pending.get(event.id);
        if (!item) throw new Error('Inbox input is not pending');
        this.failures.set(item.id, { item, runId: event.runId, reason: event.reason });
        this.pending.delete(event.id);
        break;
      }
    }
    const message = transcriptMessage(entry);
    if (message?.messageId) this.pending.delete(message.messageId);
  }

  private discardFollowups() {
    for (const { id, origin } of this.pending.values())
      if (origin.source === 'plugin' && origin.taskId) this.pending.delete(id);
  }

  inputs(): InboxEntry[] {
    const view = (item: InboxItem) => ({
      id: item.id,
      mode: item.mode,
      origin: item.origin,
      timestamp: this.accepted.get(item.id)!,
      text: item.original.userText,
      parts: presentationParts(item.original),
    });
    const entries: InboxEntry[] = [];
    for (const item of this.pending.values()) entries.push({ ...view(item), state: 'pending' });
    for (const { item, reason } of this.failures.values())
      entries.push({ ...view(item), state: 'failed', reason });
    return entries;
  }
}

export const inboxProjection = defineProjection<InboxProjection, InboxProjection, object>({
  source: 'log',
  initial: () => new InboxProjection(),
  apply: (state, entry) => state.apply(entry),
  view: (state) => state,
});

export function recoverInbox(sessions: Sessions, id: string, position: SessionHistoryPosition) {
  const inbox = inboxProjection.indexed(position, (after) =>
    [
      ...sessions.pluginRecords(id, inboxNamespace, { after }),
      ...sessions.pluginRecords(id, transcriptNamespace, { after }),
    ].sort((left, right) => left.seq - right.seq),
  );
  const expired = ({ origin }: InboxItem) => origin.source === 'plugin' && origin.taskId;
  if (![...inbox.pending.values()].some(expired)) return inbox;
  const log = sessions.log(id);
  const ids = [...inboxProjection(log).pending.values()].filter(expired).map((item) => item.id);
  if (ids.length) log.append(inboxRecord({ type: 'cancel', ids }));
  return inboxProjection(log);
}

export function replayedSubmission(log: SessionLogReader, id: string, fingerprint?: string) {
  const original = recordIn<InboxEvent>(log.latest(inboxNamespace, 'input:' + id), inboxNamespace)?.data;
  if (original?.type !== 'enqueue') return false;
  if (fingerprint !== undefined && original.item.fingerprint !== fingerprint)
    throw new DomainError(
      'submission_changed',
      'The earlier message was accepted. These edits were not sent.',
    );
  return true;
}

/** Acceptance and delivery acknowledgements live in the session log. */
export function assertNoPendingInput(log: SessionLogReader, except?: string) {
  if ([...inboxProjection(log).pending.keys()].some((id) => id !== except))
    throw new DomainError('conflict', 'Conversation has pending input');
}

export class Inbox {
  constructor(private readonly log: SessionLogPort) {}

  private get state() {
    return inboxProjection(this.log);
  }

  private append(event: InboxEvent) {
    this.log.append(inboxRecord(event));
  }

  get paused() {
    return this.state.paused;
  }

  pause() {
    if (!this.paused) this.append({ type: 'pause' });
  }

  resume() {
    if (this.paused) this.append({ type: 'resume' });
  }

  admit(origin: MessageOrigin, requested?: MessageMode): MessageMode {
    if ((origin.source === 'user' || origin.source === 'plugin') && this.state.pending.size >= 16)
      throw new DomainError('conflict', 'Queue is full');
    return requested ?? (origin.source === 'user' ? defaultMessageMode : 'queue');
  }

  pending() {
    return [...this.state.pending.values()];
  }

  next(mode?: MessageMode) {
    const pending = this.pending();
    if (mode) return pending.find((item) => item.mode === mode);
    return (
      pending.find((item) => item.mode === 'interrupt') ??
      pending.find((item) => item.mode === 'steer') ??
      pending[0]
    );
  }

  fail(item: InboxItem, runId: string, reason: string) {
    if (this.state.pending.has(item.id)) this.append({ type: 'fail', id: item.id, runId, reason });
  }

  retry(id: string, options: ModelOptions) {
    this.append({ type: 'retry', id, options });
  }

  private discard(matches: (item: Pick<InboxItem, 'id' | 'mode'>) => boolean, includeFailed = true) {
    const items = includeFailed
      ? [...this.pending(), ...[...this.state.failures.values()].map(({ item }) => item)]
      : this.pending();
    const ids = items.filter(matches).map((item) => item.id);
    if (ids.length) this.append({ type: 'cancel', ids });
  }

  cancel(id?: string) {
    this.discard((item) => (id === undefined ? item.mode !== 'steer' : item.id === id));
  }

  cancelSteering() {
    this.discard((item) => item.mode === 'steer', false);
  }
}
