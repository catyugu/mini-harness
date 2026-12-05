import { transcriptMessage } from './transcript.ts';
import { recordIn, type SessionLogPort, type SessionLogReader } from '@mini-harness/sessions/log-api';
import { defaultMessageMode, messageModes, type MessageMode, type QueueEntry } from './shared/stream.ts';

import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import type { InboxPolicy } from './api.ts';
import type { PreparedInput } from './execution-api.ts';

export interface InboxItem extends PreparedInput {
  id: string;
  mode: MessageMode;
}

type InboxEvent =
  | { type: 'enqueue'; item: InboxItem }
  | { type: 'pause' }
  | { type: 'cancel'; ids: string[] }
  | { type: 'fail'; id: string; reason: string };

export const inboxNamespace = 'runs/inbox';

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
  readonly failures: QueueEntry[] = [];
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
          if (this.failures.length === 5) this.failures.shift();
          this.failures.push({ ...queueEntry(item), state: 'failed', reason: event.reason });
          this.pending.delete(event.id);
          break;
        }
      }
      const message = transcriptMessage(entry);
      if (message?.inboxId) {
        if (!this.pending.delete(message.inboxId)) throw new Error('Inbox input is not pending');
      }
      this.seq = entry.seq;
    }
    return this;
  }

  queue() {
    return [...Array.from(this.pending.values(), queueEntry), ...structuredClone(this.failures)];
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
export class Inbox {
  constructor(private readonly log: SessionLogPort) {}

  private get state() {
    return inboxProjection(this.log);
  }

  private append(event: InboxEvent) {
    this.log.append({
      type: 'plugin-record',
      namespace: inboxNamespace,
      scope: 'session',
      data: event,
      attachments: event.type === 'enqueue' ? event.item.original.attachments.map(({ id }) => id) : undefined,
    });
  }

  enqueue(item: InboxItem) {
    if (this.has(item.id)) throw new Error('Inbox delivery ID already exists');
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

  get size() {
    return this.state.pending.size;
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

const admit: InboxPolicy = (origin, mode, pending) => {
  if ((origin.source === 'user' || origin.source === 'plugin') && pending >= 16)
    throw new DomainError('conflict', 'Queue is full');
  return mode ?? (origin.source === 'user' ? defaultMessageMode : 'queue');
};

export const metadata = {
  title: 'Inbox policy',
  description: 'Choose the input mode and enforce the default queue capacity.',
};

export const deliveryPolicy = {
  provide: ['harnessInboxPolicy'],
  apply(ctx: Context) {
    ctx.provide('harnessInboxPolicy', admit);
  },
};
