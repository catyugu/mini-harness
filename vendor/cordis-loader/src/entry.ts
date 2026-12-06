import { FiberState, Inject, isObject, type Context, type Fiber, type FiberEntry, type Plugin } from '@mini-harness/cordis'
import type { EntryComposition } from './tree.ts'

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
  module: string
  source?: string
  disabled?: boolean
  config?: Record<string, unknown>
  isolate?: readonly string[]
  entries?: readonly EntryOptions[]
  resources?: readonly string[]
  placement?: { key: object, extend(ctx: Context): Context }
}

export interface LoadedModule {
  plugin: Plugin
  url?: string
  metadata?: unknown
  prepare?: (ctx: Context) => void | Promise<void>
}

export type ModuleResolver = (entry: EntryOptions) => LoadedModule | Promise<LoadedModule>

export class Entry implements FiberEntry {
  fiber?: Fiber
  readonly children = new Map<string, Entry>()
  composer?: (entries: readonly EntryOptions[], composition: EntryComposition) => void | Promise<void>
  module?: LoadedModule
  private failure?: unknown
  _initTask?: Promise<void>

  readonly context: Context

  constructor(public options: EntryOptions, parent: Context) {
    const context = (options.isolate ?? []).reduce((ctx, name) => ctx.isolate(name), parent)
    this.context = options.placement?.extend(context) ?? context
  }

  get active() {
    return this.fiber?.state === FiberState.ACTIVE
  }

  get error() {
    return this.failure ?? this.fiber?.error
  }

  prepare(ctx: Context) {
    return this.module?.prepare?.(ctx)
  }

  matches(options: EntryOptions) {
    const previous = this.options
    return previous.module === options.module && previous.source === options.source &&
      Boolean(previous.disabled) === Boolean(options.disabled) && Boolean(previous.live) === Boolean(options.live) &&
      previous.placement?.key === options.placement?.key &&
      sameData(previous.isolate, options.isolate) && sameData(previous.resources, options.resources) &&
      sameData(Inject.resolve(previous.inject), Inject.resolve(options.inject))
  }

  async start(resolve: ModuleResolver) {
    if (this.options.disabled || this.fiber) return
    try {
      await (this._initTask ??= this._init(resolve))
    } finally {
      this._initTask = undefined
    }
  }

  private async _init(resolve: ModuleResolver) {
    this.failure = undefined
    try {
      this.module = await resolve(this.options)
      this.fiber = this.context.registry.plugin(this.module.plugin, this.options.config ?? {}, undefined, this).ctx.fiber
    } catch (error) {
      this.failure = error ?? new Error('Plugin import failed')
    }
  }

  async update(options: EntryOptions, resolve: ModuleResolver) {
    const previous = this.options
    this.options = options
    if (options.disabled || sameData(previous.config, options.config)) return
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
