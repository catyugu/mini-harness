import type { Context, Fiber } from '@mini-harness/cordis'
import { Entry, sameData, type EntryOptions, type ModuleResolver } from './entry.ts'

type Entries = Map<string, Entry>

/** The candidate introduced a failure importing, activating or updating an entry. */
export class EntryUpdateError extends Error {
  name = 'EntryUpdateError'

  constructor(readonly entryId: string, cause: unknown) {
    super('Plugin ' + entryId + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause })
  }
}

type Transaction = {
  configure(): void | Promise<void>
  commit(): void
  restore(): void | Promise<void>
}

/** Own the entry compositions in one Cordis runtime. Contexts define their visibility and lifetime. */
export class EntryTree {
  private tail: Promise<unknown> = Promise.resolve()
  private closed = false
  private readonly root: Entries = new Map()
  private readonly groups = new Map<string, { context: Context, entries: Entries }>()
  reconciling = false

  constructor(readonly context: Context, private readonly resolve: ModuleResolver) {}

  get(id: string) {
    return this.root.get(id) ?? this.groups.get(id.slice(0, id.lastIndexOf('/')))?.entries.get(id)
  }

  *values() {
    yield* this.root.values()
    for (const group of this.groups.values()) yield* group.entries.values()
  }

  /** Apply a set of entries, optionally reconciling scoped entries and committing persistent state. */
  async update(options: readonly EntryOptions[], transaction?: Transaction) {
    if (this.closed) throw new Error('Entry tree is closed')
    return this.enqueue(async () => {
      this.reconciling = true
      try {
        if (!transaction) return await this.reconcile(this.root, this.context, options)
        const previous = [...this.root.values()].map(({ options }) => options)
        const before = new Map([...this.values()].map(entry => [entry.options.id, {
          options: entry.options, active: entry.active, error: entry.error,
        }]))
        try {
          await this.reconcile(this.root, this.context, options)
          await transaction.configure()
          await this.settle()
          for (const entry of this.values()) {
            const old = before.get(entry.options.id)
            if (entry.error !== undefined && (old?.error === undefined || !sameData(old.options, entry.options))) {
              throw new EntryUpdateError(entry.options.id, entry.error)
            }
          }
          transaction.commit()
        } catch (error) {
          try {
            await this.reconcile(this.root, this.context, previous)
            await transaction.restore()
            await this.settle()
            for (const [id, old] of before) {
              if (old.active && !this.get(id)?.active) {
                throw new Error('Could not reactivate plugin ' + id, { cause: this.get(id)?.error })
              }
            }
          } catch (restore) {
            throw new AggregateError([error, restore], 'Could not restore plugin configuration')
          }
          throw error
        }
        return this.failures(this.root)
      } finally {
        this.reconciling = false
      }
    })
  }

  /** Reconcile entries in a child context. Its owner drops this group on disposal. */
  async setGroup(key: string, context: Context, options: readonly EntryOptions[]) {
    if (this.closed) return new Map<string, unknown>()
    let group = this.groups.get(key)
    if (group && group.context !== context) {
      await this.dropGroup(key)
      group = undefined
    }
    if (!group) this.groups.set(key, group = { context, entries: new Map() })
    return this.reconcile(group.entries, context, options)
  }

  async dropGroup(key: string) {
    const group = this.groups.get(key)
    if (!group) return
    this.groups.delete(key)
    await Promise.all([...group.entries.values()].map(entry => entry.stop()))
  }

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.tail.then(work)
    this.tail = next.catch(() => {})
    return next
  }

  private async reconcile(entries: Entries, context: Context, options: readonly EntryOptions[]) {
    const desired = new Map(options.map(option => [option.id, option]))
    if (desired.size !== options.length) throw new Error('Duplicate loader entry ID')
    const removed: Entry[] = []
    for (const [id, entry] of entries) {
      const next = desired.get(id)
      if (next && entry.matches(next)) continue
      entries.delete(id)
      removed.push(entry)
    }
    // Cordis decides dependency teardown order across all affected fibers.
    await Promise.all(removed.map(entry => entry.stop()))
    await Promise.all(options.map(option => {
      const previous = entries.get(option.id)
      if (previous) return previous.update(option, this.resolve)
      const entry = new Entry(option, context)
      entries.set(option.id, entry)
      return entry.start(this.resolve)
    }))
    await this.settle([...entries.keys()])
    return this.failures(entries)
  }

  private failures(entries: Entries) {
    const failures = new Map<string, unknown>()
    for (const [id, entry] of entries) if (entry.error !== undefined) failures.set(id, entry.error)
    return failures
  }

  /** Return the current imports and lifecycle work owned by the selected entries. */
  private getTasks(ids?: readonly string[]) {
    const entries = ids ? ids.flatMap(id => this.get(id) ?? []) : [...this.values()]
    const roots = new Set(entries.flatMap(({ fiber }) => fiber ? [fiber] : []))
    const tasks = new Set(entries.flatMap(entry => entry._initTask ?? []))
    for (const runtime of this.context.registry.values()) {
      for (const fiber of runtime.fibers) {
        if (!fiber.inertia) continue
        for (let owner: Fiber = fiber; owner.runtime; owner = owner.parent.fiber) {
          if (!roots.has(owner)) continue
          tasks.add(fiber.inertia)
          break
        }
      }
    }
    return [...tasks]
  }

  /** Wait for current import and lifecycle work, optionally restricted to selected entry subtrees. */
  async settle(ids?: readonly string[]) {
    while (true) {
      const tasks = this.getTasks(ids)
      if (!tasks.length) return
      const results = await Promise.allSettled(tasks)
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason
      }
    }
  }

  close() {
    this.closed = true
    return this.enqueue(async () => {
      const entries = [...this.values()]
      this.root.clear()
      this.groups.clear()
      await Promise.all(entries.map(entry => entry.stop()))
    })
  }
}
