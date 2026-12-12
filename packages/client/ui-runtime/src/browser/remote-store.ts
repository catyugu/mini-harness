import { createNotifier } from './observable.ts';

interface ScopedRefresh<T> {
  fetch(ids: string[]): Promise<T>;
  merge(current: T, updated: T, ids: ReadonlySet<string>): T;
}

export class RemoteStore<T> {
  private readonly notifications: ReturnType<typeof createNotifier>;
  private snapshot: T | undefined;
  private revision = -1;
  private generation = 0;
  private full = false;
  private readonly dirty = new Set<string>();
  private pending?: Promise<void>;

  constructor(
    signal: AbortSignal,
    private readonly fetchSnapshot: () => Promise<T>,
    private readonly scoped?: ScopedRefresh<T>,
  ) {
    this.notifications = createNotifier(signal);
  }

  getSnapshot = (): T => {
    if (this.snapshot === undefined) throw new Error('Remote snapshot has not loaded');
    return this.snapshot;
  };

  subscribe = (listener: () => void, signal?: AbortSignal) => this.notifications.subscribe(listener, signal);

  sync(revision: number, reconnect: boolean, id?: string) {
    if (!reconnect && revision <= this.revision) return this.pending;
    const consecutive = revision === this.revision + 1;
    this.revision = revision;
    if (!reconnect && consecutive && id && this.scoped && this.snapshot !== undefined) this.dirty.add(id);
    else this.full = true;
    return this.schedule();
  }

  refresh = () => {
    this.full = true;
    return this.schedule();
  };

  refreshIds(ids: readonly string[]) {
    if (!this.scoped || this.snapshot === undefined) return this.refresh();
    for (const id of ids) this.dirty.add(id);
    return this.schedule();
  }

  /** Accept an authoritative command result without turning a later catalog read into admission failure. */
  accept(updated: T, ids: readonly string[]) {
    if (!this.scoped || this.snapshot === undefined) throw new Error('Scoped remote snapshot unavailable');
    this.generation++;
    this.publish(this.scoped.merge(this.snapshot, updated, new Set(ids)));
  }

  private publish(next: T) {
    if (JSON.stringify(this.snapshot) === JSON.stringify(next)) return;
    this.snapshot = next;
    this.notifications.notify();
  }

  private schedule() {
    this.pending ??= Promise.resolve().then(() => this.load());
    return this.pending;
  }

  private async load() {
    let next = this.snapshot;
    try {
      while (this.full || this.dirty.size) {
        const generation = this.generation;
        const full = this.full || this.dirty.size > 100;
        const dirty = new Set(this.dirty);
        this.full = false;
        this.dirty.clear();
        if (full) next = await this.fetchSnapshot();
        else {
          if (!this.scoped) throw new Error('Scoped refresh unavailable');
          const updated = await this.scoped.fetch([...dirty]);
          if (next === undefined) throw new Error('Missing remote snapshot for scoped update');
          next = this.scoped.merge(next, updated, dirty);
        }
        if (generation !== this.generation) {
          next = this.snapshot;
          this.full = true;
        }
        if (!this.full && !this.dirty.size && next !== undefined) {
          this.publish(next);
          next = this.snapshot;
        }
      }
    } catch (error) {
      this.full = true;
      throw error;
    } finally {
      delete this.pending;
    }
  }
}
