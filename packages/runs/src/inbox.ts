import { randomUUID } from 'node:crypto';
import type { SessionEntry, SessionLogPort, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { ImageInput, MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import type { ModelSelection, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { messageModes, type MessageMode, type QueueEntry } from './shared/queue.ts';

export interface InboxItem {
  id: string;
  mode: MessageMode;
  origin?: MessageOrigin;
  resume?: true;
  text: string;
  images: ImageInput[];
  input?: PreparedMessage;
  model?: ModelSelection;
  thinkingLevel?: ThinkingLevel | null;
}

type InboxEvent =
  | { type: 'enqueue'; item: InboxItem }
  | { type: 'pause' }
  | { type: 'cancel'; ids: string[] }
  | { type: 'fail'; id: string; reason: string };

export const inboxOwner = { pluginId: 'core:runs', instanceId: 'core:runs' };
const inboxKey = 'inbox:';

function queueEntry(item: InboxItem): QueueEntry {
  return {
    id: item.id,
    mode: item.mode,
    origin: item.origin,
    state: 'pending',
    summary: (item.input?.userText || item.input?.attachments[0]?.name || item.text).slice(0, 180),
  };
}

function inboxEvent(entry: SessionEntry): InboxEvent | undefined {
  if (
    entry.type === 'plugin-record' &&
    entry.owner.instanceId === inboxOwner.instanceId &&
    entry.owner.pluginId === inboxOwner.pluginId &&
    entry.key?.startsWith(inboxKey)
  )
    return entry.data as InboxEvent;
}

class InboxProjection {
  private seq = 0;
  readonly seen = new Set<string>();
  readonly pending = new Map<string, InboxItem>();
  readonly failures: QueueEntry[] = [];
  paused = false;
  firstUserInputId?: string;

  sync(log: SessionLogReader) {
    for (const entry of log.entries(this.seq)) {
      const event = inboxEvent(entry);
      switch (event?.type) {
        case 'enqueue': {
          const { item } = event;
          if (
            typeof item?.id !== 'string' ||
            !item.id ||
            !messageModes.includes(item.mode) ||
            typeof item.text !== 'string' ||
            !Array.isArray(item.images) ||
            this.seen.has(item.id)
          )
            throw new Error('Invalid queued input');
          this.seen.add(item.id);
          this.pending.set(item.id, item);
          if (item.resume) this.paused = false;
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
      if (entry.type === 'message' && entry.inboxId) {
        if (entry.message.role !== 'user' || !this.pending.delete(entry.inboxId))
          throw new Error('Inbox input is not pending');
        if ((entry.origin?.source ?? 'user') === 'user') this.firstUserInputId ??= entry.id;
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
      owner: inboxOwner,
      scope: 'session',
      key: inboxKey + randomUUID(),
      data: event,
      attachments:
        event.type === 'enqueue' ? event.item.input?.attachments.flatMap(({ id }) => id ?? []) : undefined,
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

  pending() {
    return [...this.state.pending.values()];
  }

  queue() {
    return this.state.queue();
  }

  private next(modes: readonly MessageMode[]) {
    const pending = this.pending();
    for (const mode of modes) {
      const item = pending.find((item) => item.mode === mode);
      if (item) return item;
    }
  }

  private fail(item: InboxItem, error: unknown) {
    if (this.state.pending.has(item.id))
      this.append({
        type: 'fail',
        id: item.id,
        reason: error instanceof Error ? error.message : String(error),
      });
  }

  hasValid(mode: InboxItem['mode'], validate: (item: InboxItem) => unknown) {
    for (let item = this.next([mode]); item; item = this.next([mode])) {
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
    modes: readonly InboxItem['mode'][],
    signal: AbortSignal,
    prepare: (item: InboxItem) => Promise<P>,
    commit: (item: InboxItem, prepared: P) => Promise<void>,
    requireInput = false,
  ) {
    signal.throwIfAborted();
    let failure: { error: unknown } | undefined;
    for (let item = this.next(modes); item; item = this.next(modes)) {
      let prepared: P;
      try {
        prepared = await prepare(item);
      } catch (error) {
        signal.throwIfAborted();
        this.fail(item, error);
        failure = { error };
        continue;
      }
      signal.throwIfAborted();
      if (this.next(modes)?.id !== item.id) continue;
      await commit(item, prepared);
      return true;
    }
    if (requireInput && failure) throw failure.error;
    return false;
  }

  cancel(id?: string) {
    const ids = this.pending()
      .filter((item) => id === undefined || item.id === id)
      .map((item) => item.id);
    if (ids.length) this.append({ type: 'cancel', ids });
    return this.queue();
  }
}
