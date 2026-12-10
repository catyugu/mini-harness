import { defineProjection } from '@mini-harness/sessions/projection';
import { transcriptMessage } from './transcript.ts';
import {
  recordIn,
  type PluginRecord,
  type SessionLogPort,
  type SessionLogReader,
} from '@mini-harness/sessions/log-api';
import { defaultMessageMode, messageModes, type MessageMode, type QueueEntry } from './shared/stream.ts';

import { DomainError } from '@mini-harness/platform/errors';
import type { MessageOrigin } from '@mini-harness/input/message';
import type { PreparedInput } from './execution-api.ts';

export interface InboxItem extends PreparedInput {
  id: string;
  mode: MessageMode;
  revision?: { parentId: string | null; expectedLeafId: string | null };
}

type InboxEvent =
  | { type: 'enqueue'; item: InboxItem }
  | { type: 'pause' | 'resume' }
  | { type: 'cancel'; ids: string[] }
  | { type: 'retry'; id: string }
  | { type: 'fail'; id: string; runId: string; reason: string };

export const inboxNamespace = 'runs/inbox';

export function inboxRecord(event: InboxEvent): PluginRecord<InboxEvent> {
  const record: PluginRecord<InboxEvent> = {
    type: 'plugin-record',
    namespace: inboxNamespace,
    category: 'execution',
    data: event,
  };
  if (event.type === 'enqueue') {
    record.key = 'input:' + event.item.id;
    record.attachments = event.item.original.attachments.map(({ id }) => id);
  } else if (event.type === 'fail') {
    record.key = 'failure:' + event.runId;
  }
  return record;
}

export function failedSubmission(log: SessionLogReader, runId: string) {
  const failure = recordIn<InboxEvent>(log.latest(inboxNamespace, 'failure:' + runId), inboxNamespace)?.data;
  if (failure?.type !== 'fail' || !inboxProjection(log).failures.has(failure.id)) return;
  const input = recordIn<InboxEvent>(log.latest(inboxNamespace, 'input:' + failure.id), inboxNamespace)?.data;
  if (input?.type === 'enqueue') return input.item;
}

function queueEntry(item: InboxItem): QueueEntry {
  return {
    id: item.id,
    mode: item.mode,
    origin: item.origin,
    state: 'pending',
    text: item.original.userText,
    attachments: [...item.original.attachments],
  };
}

class InboxProjection {
  readonly seen = new Set<string>();
  readonly timestamps = new Map<string, number>();
  readonly pending = new Map<string, InboxItem>();
  readonly failures = new Map<string, QueueEntry>();
  paused = false;

  apply(entry: import('@mini-harness/sessions/log-api').SessionEntry, log: SessionLogReader) {
    const event = recordIn<InboxEvent>(entry, inboxNamespace)?.data;
    switch (event?.type) {
      case 'enqueue': {
        const { item } = event;
        if (
          typeof item?.id !== 'string' ||
          !item.id ||
          !messageModes.includes(item.mode) ||
          typeof item.text !== 'string' ||
          !Array.isArray(item.images) ||
          typeof item.original?.userText !== 'string' ||
          !Array.isArray(item.original.attachments) ||
          !item.origin ||
          this.seen.has(item.id)
        )
          throw new Error('Invalid queued input');
        this.seen.add(item.id);
        this.timestamps.set(item.id, Date.parse(entry.timestamp));
        this.pending.set(item.id, item);
        if (item.origin.source === 'user') this.paused = false;
        break;
      }
      case 'pause':
      case 'resume':
        this.paused = event.type === 'pause';
        break;
      case 'cancel':
        for (const id of event.ids) {
          this.pending.delete(id);
          this.failures.delete(id);
        }
        break;
      case 'retry': {
        const accepted = recordIn<InboxEvent>(
          log.latest(inboxNamespace, 'input:' + event.id),
          inboxNamespace,
        )?.data;
        if (accepted?.type !== 'enqueue') throw new Error('Missing accepted input');
        this.failures.delete(event.id);
        this.pending.set(event.id, accepted.item);
        this.paused = false;
        break;
      }
      case 'fail': {
        const item = this.pending.get(event.id);
        if (!item) throw new Error('Inbox input is not pending');
        if (this.failures.size === 5) this.failures.delete(this.failures.keys().next().value!);
        this.failures.set(item.id, { ...queueEntry(item), state: 'failed', reason: event.reason });
        this.pending.delete(event.id);
        break;
      }
    }
    const message = transcriptMessage(entry);
    if (message?.messageId) this.pending.delete(message.messageId);
  }

  queue() {
    return [
      ...Array.from(this.pending.values(), queueEntry),
      ...structuredClone([...this.failures.values()]),
    ];
  }
}

export const inboxProjection = defineProjection({
  source: 'log',
  initial: () => new InboxProjection(),
  apply: (state, entry, log) => state.apply(entry, log),
  view: (state) => state,
});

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

  enqueue(item: InboxItem) {
    this.append({ type: 'enqueue', item });
  }

  has(id: string) {
    return this.state.seen.has(id);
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

  queue() {
    return this.state.queue();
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

  retry(id: string) {
    this.append({ type: 'retry', id });
  }

  private discard(matches: (item: Pick<InboxItem, 'id' | 'mode'>) => boolean, includeFailed = true) {
    const items = includeFailed ? [...this.pending(), ...this.state.failures.values()] : this.pending();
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
