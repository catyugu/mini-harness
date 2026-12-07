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
import type { ModelOptions } from '@mini-harness/llm/vocabulary';

export interface InboxItem extends PreparedInput {
  id: string;
  mode: MessageMode;
}

type InboxEvent =
  | { type: 'enqueue'; item: InboxItem }
  | { type: 'pause' }
  | { type: 'cancel'; ids: string[] }
  | { type: 'fail'; id: string; reason: string }
  | { type: 'retry'; id: string; options: ModelOptions };

export const inboxNamespace = 'runs/inbox';

export function inboxRecord(event: InboxEvent): PluginRecord<InboxEvent> {
  return {
    type: 'plugin-record',
    namespace: inboxNamespace,
    category: 'execution',
    data: event,
    attachments: event.type === 'enqueue' ? event.item.original.attachments.map(({ id }) => id) : undefined,
  };
}

function queueEntry(item: InboxItem): QueueEntry {
  return {
    id: item.id,
    mode: item.mode,
    origin: item.origin,
    state: 'pending',
    summary: (item.original.userText || item.original.attachments[0]?.name || item.text).slice(0, 180),
  };
}

class InboxProjection {
  private seq = 0;
  readonly seen = new Set<string>();
  readonly pending = new Map<string, InboxItem>();
  readonly failures = new Map<string, { item: InboxItem; reason: string }>();
  paused = false;

  sync(log: SessionLogReader) {
    for (const entry of log.entries(this.seq)) {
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
          this.pending.set(item.id, item);
          if (item.origin.source === 'user') this.paused = false;
          break;
        }
        case 'pause':
          this.paused = true;
          break;
        case 'cancel':
          for (const id of event.ids) this.pending.delete(id);
          break;
        case 'fail': {
          const item = this.pending.get(event.id);
          if (!item) throw new Error('Inbox input is not pending');
          if (this.failures.size === 5) this.failures.delete(this.failures.keys().next().value!);
          this.failures.set(item.id, { item, reason: event.reason });
          this.pending.delete(event.id);
          break;
        }
        case 'retry': {
          const failed = this.failures.get(event.id);
          if (!failed) throw new Error('Inbox input is not failed');
          this.failures.delete(event.id);
          this.pending.set(event.id, { ...failed.item, ...event.options });
          this.paused = false;
          break;
        }
      }
      const message = transcriptMessage(entry);
      if (message?.messageId) this.pending.delete(message.messageId);
      this.seq = entry.seq;
    }
    return this;
  }

  queue() {
    return [
      ...Array.from(this.pending.values(), queueEntry),
      ...Array.from(
        this.failures.values(),
        ({ item, reason }): QueueEntry => ({ ...queueEntry(item), state: 'failed', reason }),
      ),
    ];
  }
}

const projections = new WeakMap<SessionLogReader, InboxProjection>();
export function inboxProjection(log: SessionLogReader) {
  let state = projections.get(log);
  if (!state) {
    state = new InboxProjection();
    projections.set(log, state);
  }
  return state.sync(log);
}

/** Acceptance and delivery acknowledgements live in the session log. */
export function assertNoPendingInput(log: SessionLogReader) {
  if (inboxProjection(log).pending.size) throw new DomainError('conflict', 'Conversation has pending input');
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

  private next(mode?: MessageMode) {
    const pending = this.pending();
    if (mode) return pending.find((item) => item.mode === mode);
    return (
      pending.find((item) => item.mode === 'interrupt') ??
      pending.find((item) => item.mode === 'steer') ??
      pending[0]
    );
  }

  retry(id: string, options: ModelOptions) {
    const failed = this.state.failures.get(id);
    if (!failed) throw new DomainError('conflict', 'Inbox input is no longer failed');
    const mode = this.admit(failed.item.origin, failed.item.mode);
    this.append({ type: 'retry', id, options });
    return mode;
  }

  private fail(item: InboxItem, error: unknown) {
    if (this.state.pending.has(item.id))
      this.append({
        type: 'fail',
        id: item.id,
        reason: error instanceof Error ? error.message : String(error),
      });
  }

  findValidSteering(validate: (item: PreparedInput) => unknown) {
    for (let item = this.next('steer'); item; item = this.next('steer')) {
      try {
        validate(item);
        return true;
      } catch (error) {
        this.fail(item, error);
      }
    }
    return false;
  }

  async deliver<P>(
    mode: MessageMode | undefined,
    signal: AbortSignal,
    prepare: (item: InboxItem) => Promise<P>,
    commit: (item: InboxItem, prepared: P) => void,
  ) {
    let failure: Error | undefined;
    for (let item = this.next(mode); item; item = this.next(mode)) {
      let prepared: P;
      try {
        prepared = await prepare(item);
      } catch (error) {
        signal.throwIfAborted();
        this.fail(item, error);
        failure = error instanceof Error ? error : new Error(String(error));
        continue;
      }
      signal.throwIfAborted();
      if (this.next(mode)?.id !== item.id) continue;
      commit(item, prepared);
      return item;
    }
    if (!mode && failure) throw failure;
  }

  cancel(id?: string) {
    const ids = this.pending()
      .filter((item) => id === undefined || item.id === id)
      .map((item) => item.id);
    if (ids.length) this.append({ type: 'cancel', ids });
    return this.queue();
  }
}
