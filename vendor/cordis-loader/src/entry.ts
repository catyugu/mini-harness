import { FiberState, Inject, isObject, type Context, type Fiber, type FiberEntry, type Plugin } from '@mini-harness/cordis'
import type { EntryComposition, EntryTree } from './tree.ts'
import { evaluate, interpolate, isJsExpr, type JsExpr } from './expression.ts'

// Profile configs are data. Object key order has no effect on activation.
export function sameData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameData(value, right[index]))
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  const entries = Object.entries(left)
  return entries.length === Object.keys(right).length &&
    entries.every(([key, value]) => Object.hasOwn(right, key) && sameData(value, Reflect.get(right, key)))
}

export type EntryOptions = FiberEntry['options'] & {
  name: string
  source?: string
  disabled?: boolean | JsExpr | null
  group?: boolean | null
  config?: any
  isolate?: Record<string, true | string> | null
  intercept?: Record<string, unknown> | null
  resources?: readonly string[]
  placement?: { key: object, extend(ctx: Context): Context }
}

export type LoadedModule = {
  url?: string
  metadata?: unknown
  prepare?: (ctx: Context) => void | Promise<void>
} & ({ plugin: Plugin } | { plugin?: never, url: string })

export type ModuleResolver = (entry: EntryOptions) => LoadedModule | Promise<LoadedModule>

export class Entry implements FiberEntry {
  fiber?: Fiber
  readonly children = new Map<string, Entry>()
  composer?: (entries: readonly EntryOptions[], composition: EntryComposition) => void | Promise<void>
  module?: LoadedModule
  private failure?: unknown
  private compositionFailure?: unknown
  _initTask?: Promise<void>
  _compositionTask?: Promise<void>

  readonly context: Context

  constructor(public options: EntryOptions, parent: Context, readonly tree: EntryTree) {
    let context = parent
    for (const [name, label] of Object.entries(options.isolate ?? {}))
      context = context.isolate(name, label === true ? undefined : tree.isolation(name, label))
    for (const [name, value] of Object.entries(options.intercept ?? {}))
      context = context.intercept(name, value)
    this.context = options.placement?.extend(context) ?? context
  }

  get disabled() {
    const value = this.options.disabled
    return isJsExpr(value) ? Boolean(evaluate(this.context, value.__jsExpr)) : Boolean(value)
  }

  get entries(): readonly EntryOptions[] {
    return this.options.group ? this.options.config ?? [] : []
  }

  resolveConfig(ctx: Context, config: unknown) {
    return this.options.group ? config : interpolate(ctx, config)
  }

  get active() {
    return this.fiber?.state === FiberState.ACTIVE
  }

  // Discovery-only entries resolve a module address but never own a runtime Fiber.
  get ready() {
    return this.active || (!!this.module && !this.module.plugin && this.error === undefined)
  }

  get error() {
    return this.failure ?? this.compositionFailure ?? this.fiber?.error
  }

  prepare(ctx: Context) {
    ctx.effect(() => async () => {
      await this._compositionTask
      this.children.clear()
      delete this.composer
      this.compositionFailure = undefined
    })
    return this.module?.prepare?.(ctx)
  }

  // Child consumers can require services provided by this activation. Start
  // their composition only after the parent has published those services.
  activate(ctx: Context) {
    void this.refreshChildren(ctx)
  }

  refreshChildren(ctx: Context): Promise<void> | undefined {
    if (!this.composer && !this.options.group) return
    if (this._compositionTask) return this._compositionTask
    const signal = ctx.fiber.signal
    this.compositionFailure = undefined
    const task = Promise.resolve().then(async () => {
      if (!signal.aborted) await this.tree.mountChildren(this, ctx)
    }).catch(error => {
      if (!signal.aborted) {
        this.compositionFailure = error ?? new Error('Child composition failed')
        ctx.logger.error(this.compositionFailure)
      }
    }).finally(() => {
      delete this._compositionTask
    })
    return this._compositionTask = task
  }

  matches(options: EntryOptions) {
    const previous = this.options
    return previous.name === options.name && previous.source === options.source &&
      sameData(previous.disabled, options.disabled) && previous.group === options.group &&
      previous.placement?.key === options.placement?.key &&
      sameData(previous.isolate, options.isolate) && sameData(previous.intercept, options.intercept) &&
      sameData(previous.resources, options.resources) &&
      sameData(Inject.resolve(previous.inject), Inject.resolve(options.inject))
  }

  async start(resolve: ModuleResolver) {
    if (this.disabled || this.fiber) return
    try {
      await (this._initTask ??= this._init(resolve))
    } finally {
      delete this._initTask
    }
  }

  private async _init(resolve: ModuleResolver) {
    this.failure = undefined
    const signal = this.context.fiber.signal
    try {
      this.module = await resolve(this.options)
      if (signal.aborted) return
      if (!this.module.plugin) {
        if (!sameData(this.options.config ?? {}, {})) throw new TypeError('A discovery-only entry cannot own configuration')
        return
      }
      this.fiber = this.context.registry.plugin(this.module.plugin, this.options.config ?? {}, undefined, this).ctx.fiber
    } catch (error) {
      this.failure = error ?? new Error('Plugin import failed')
    }
  }

  async update(options: EntryOptions, resolve: ModuleResolver) {
    const previous = this.options
    this.options = options
    if (this.disabled || options.group || sameData(previous.config, options.config)) return
    if (!this.fiber) return this.start(resolve)
    const config = options.config ?? {}
    this.failure = undefined
    // A schema rejection leaves the working fiber untouched, including its raw input.
    if (this.active && !this.fiber.error && sameData(this.fiber.rawConfig, config)) return
    try {
      await this.fiber.update(config, true)
    } catch (error) {
      this.failure = error ?? new Error('Plugin update failed')
    }
  }

  async stop() {
    if (this._initTask) await this._initTask
    await this.fiber?.dispose()
  }
}

export function pluginModule(exports: Record<string, unknown>): Plugin {
  let plugin = exports.default ?? exports
  // Normalize a second default export only when declared by the CJS interop marker.
  // https://esbuild.github.io/content-types/#default-interop
  if (isObject(plugin) && Reflect.get(plugin, '__esModule')) {
    plugin = Reflect.get(plugin, 'default') ?? plugin
  }
  if (typeof plugin === 'function' || (isObject(plugin) && typeof Reflect.get(plugin, 'apply') === 'function')) {
    return plugin as Plugin
  }
  throw new TypeError('Expected a Cordis plugin')
}

export function entryFiber(ctx: Context) {
  for (let fiber = ctx.fiber; fiber.runtime; fiber = fiber.parent.fiber) {
    if (fiber.entry) return fiber
  }
}

export function pluginEntryFiber(ctx: Context): Fiber {
  const fiber = entryFiber(ctx)
  if (fiber) return fiber
  throw new Error('Plugin configuration requires a Loader entry')
}
