import type { Context, Fiber } from '@mini-harness/cordis'
import { Entry, sameData, type EntryOptions, type ModuleResolver } from './entry.ts'

declare module '@mini-harness/cordis' {
  interface Events {
    'loader/settled'(): void
  }
}

type Entries = Map<string, Entry>

/** The candidate introduced a failure importing, activating or updating an entry. */
export class EntryUpdateError extends Error {
  override name = 'EntryUpdateError'

  constructor(readonly entryId: string, cause: unknown) {
    super('Plugin ' + entryId + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause })
  }
}

/** Mutation operations for one turn of the tree's queue. */
export interface EntryComposition {
  update(options: readonly EntryOptions[], commit?: () => void): Promise<Map<string, unknown>>
  children(owner: Context, options: readonly EntryOptions[], commit?: () => void): Promise<Map<string, unknown>>
}

const group = { apply() {} }
const walk = function* (entries: Entries): Generator<Entry> {
  for (const entry of entries.values()) {
    yield entry
    yield* walk(entry.children)
  }
}

/** Own the entry compositions in one Cordis runtime. Contexts define their visibility and lifetime. */
export class EntryTree {
  private tail: Promise<unknown> = Promise.resolve()
  private closed = false
  private readonly root: Entries = new Map()
  private readonly realms = new Map<string, symbol>()
  reconciling = false

  constructor(readonly context: Context, private readonly resolveModule: ModuleResolver) {}

  isolation(name: string, label: string) {
    const key = JSON.stringify([name, label])
    let realm = this.realms.get(key)
    if (!realm) this.realms.set(key, realm = Symbol(name + '@' + label))
    return realm
  }

  get(id: string) {
    if (this.root.has(id)) return this.root.get(id)
    for (const entry of this.values()) if (entry.options.id === id) return entry
  }

  values() {
    return walk(this.root)
  }

  async run<T>(work: (composition: EntryComposition) => T | Promise<T>) {
    if (this.closed) throw new Error('Entry tree is closed')
    return this.enqueue(async () => {
      this.reconciling = true
      try {
        await this.settle()
        return await work(this.composition)
      } finally {
        this.reconciling = false
        this.context.emit('loader/settled')
      }
    })
  }

  async idle() {
    await this.tail
  }

  update(options: readonly EntryOptions[], commit?: () => void) {
    return this.run(composition => composition.update(options, commit))
  }

  private readonly composition: EntryComposition = {
    update: (options, commit) => this.updateEntries(this.root, this.context, options, commit),
    children: (owner, options, commit) => this.updateEntries(this.ownedEntry(owner).children, owner, options, commit),
  }

  /** Register the child composition for the lifetime of the owning activation. */
  compose(owner: Context, composer: NonNullable<Entry['composer']>) {
    const entry = this.ownedEntry(owner)
    entry.composer = composer
  }

  private ownedEntry(owner: Context) {
    const entry = owner.fiber.entry
    if (!(entry instanceof Entry) || entry.tree !== this || entry.fiber !== owner.fiber) {
      throw new Error('Entry does not own this composition')
    }
    return entry
  }

  private async updateEntries(entries: Entries, context: Context, options: readonly EntryOptions[], commit?: () => void) {
    if (!commit) {
      await this.reconcile(entries, context, options)
      await this.waitForEntries([...entries.values()])
      return this.failures(entries)
    }
    const previous = [...entries.values()].map(({ options }) => options)
    const before = new Map([...walk(entries)].map(entry => [entry.options.id, {
      options: entry.options, active: entry.active, error: entry.error,
    }]))
    try {
      await this.reconcile(entries, context, options)
      await this.waitForEntries([...entries.values()])
      for (const entry of walk(entries)) {
        const old = before.get(entry.options.id)
        if (entry.error !== undefined && (old?.error === undefined ||
            !entry.matches(old.options) || !sameData(old.options.config, entry.options.config))) {
          throw new EntryUpdateError(entry.options.id, entry.error)
        }
      }
      commit()
    } catch (error) {
      try {
        await this.reconcile(entries, context, previous)
        await this.waitForEntries([...entries.values()])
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
    return this.failures(entries)
  }

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.tail.then(work)
    this.tail = next.catch(() => {})
    return next
  }

  private async reconcile(entries: Entries, context: Context, options: readonly EntryOptions[]) {
    const ids = new Set<string>()
    function validate(options: readonly EntryOptions[]) {
      for (const { id, group, config } of options) {
        if (ids.has(id)) throw new Error('Duplicate loader entry ID: ' + id)
        ids.add(id)
        if (group) {
          if (!Array.isArray(config)) throw new Error('Group configuration must be an entry list: ' + id)
          validate(config)
        }
      }
    }
    validate(options)
    const removed: Entry[] = []
    this.prune(entries, options, removed)
    // Dispose old subtrees before starting replacements, including entries that moved to a different parent.
    await Promise.all(removed.map(entry => entry.stop()))
    await this.apply(entries, context, options)
  }

  private prune(entries: Entries, options: readonly EntryOptions[], removed: Entry[]) {
    const desired = new Map(options.map(option => [option.id, option]))
    for (const [id, entry] of entries) {
      const next = desired.get(id)
      if (next && entry.matches(next)) {
        if (!entry.composer) this.prune(entry.children, next.group ? next.config : [], removed)
      } else {
        entries.delete(id)
        removed.push(entry)
      }
    }
  }

  private readonly resolve: ModuleResolver = options =>
    options.name === 'cordis:group' ? { plugin: group } : this.resolveModule(options)

  private async apply(entries: Entries, context: Context, options: readonly EntryOptions[]) {
    if (context.fiber.signal.aborted) return
    const existing = new Map([...entries.values()].filter(entry => entry.active).map(entry => [entry, entry.fiber!.signal]))
    await Promise.all(options.map(option => {
      const previous = entries.get(option.id)
      if (previous) return previous.update(option, this.resolve)
      const entry = new Entry(option, context, this)
      entries.set(option.id, entry)
      return entry.start(this.resolve)
    }))
    await this.waitForEntries([...entries.values()])
    // New activations mount their own children. Reconcile declarations only
    // for activations that survived this edit.
    await Promise.all([...entries.values()].map(entry => {
      if (entry.active && existing.get(entry) === entry.fiber!.signal) {
        return entry.refreshChildren(entry.fiber!.ctx)
      }
    }))
  }

  async mountChildren(entry: Entry, owner: Context) {
    if (entry.composer) return entry.composer(entry.entries, this.composition)
    await this.composition.children(owner, entry.entries)
  }

  private failures(entries: Entries) {
    const failures = new Map<string, unknown>()
    for (const entry of walk(entries)) if (entry.error !== undefined) failures.set(entry.options.id, entry.error)
    return failures
  }

  /** Return the current imports and lifecycle work owned by the selected entries. */
  private getTasks(entries: Entry[]) {
    const subtree = entries.flatMap(entry => [entry, ...walk(entry.children)])
    const roots = new Set(subtree.flatMap(({ fiber }) => fiber ? [fiber] : []))
    const tasks = new Set(subtree.flatMap(entry => [entry._initTask, entry._compositionTask].filter(task => task !== undefined)))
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
    await this.waitForEntries(ids ? ids.flatMap(id => this.get(id) ?? []) : [...this.root.values()])
  }

  private async waitForEntries(entries: Entry[]) {
    while (true) {
      const tasks = this.getTasks(entries)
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
      const entries = [...this.root.values()]
      this.root.clear()
      await Promise.all(entries.map(entry => entry.stop()))
    })
  }
}
