import { ScopedLayers, scopeOf } from '@mini-harness/scopes';
import { toolNamePattern } from '@mini-harness/llm';
import { Service, type Fiber, type Plugin } from '@mini-harness/cordis';
import type { ToolDefinition, ResolvedTool, ToolPort, ToolFactory, ServiceLookup } from '@mini-harness/tools';

function assertAccess(tool: ToolDefinition) {
  if (tool.access !== 'normal' && tool.access !== 'always')
    throw new Error('Tool must declare its access: ' + tool.name);
}

interface ToolRegistration {
  definition: ToolDefinition | ToolFactory;
  fiber: Fiber;
  signal: AbortSignal;
}

class ToolRegistry implements ToolPort {
  private readonly tools = new ScopedLayers<ToolRegistration>();

  register(definition: ToolDefinition | ToolFactory, fiber?: Fiber) {
    const target = Service.caller(this);
    const callerSignal = Service.callerSignal(this);
    callerSignal.throwIfAborted();
    const owner = fiber ?? target.fiber;
    const scope = scopeOf(target);
    const { name } = definition;
    if ('execute' in definition) assertAccess(definition);
    if (!toolNamePattern.test(name)) throw new Error('Invalid tool name: ' + name);
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, owner.signal, callerSignal]);
    const entry = { definition, fiber: owner, signal };
    const install = () => {
      const remove = this.tools.add(scope, name, entry);
      return () => {
        remove();
        lifetime.abort(new DOMException('Tool is no longer available: ' + name, 'AbortError'));
      };
    };
    return target.effect(() => (target.fiber === owner ? install() : owner.effect(install)));
  }

  list(resourceId?: string) {
    const caller = Service.caller(this);
    const get: ServiceLookup = (name) => caller.get(name);
    const chain = () => this.tools.chain(scopeOf(caller));
    const select = (name: string, layers = chain()) => {
      for (const layer of layers) {
        const entry = layer.get(name);
        if (!entry || entry.signal.aborted) continue;
        const { definition } = entry;
        if (!('resolve' in definition)) return entry;
        if (resourceId !== undefined && definition.visible?.(resourceId, get) !== false) return entry;
      }
    };

    const layers = chain();
    const names = new Set([...layers].reverse().flatMap((layer) => [...layer.keys()]));
    const available: ResolvedTool[] = [];
    for (const name of names) {
      const selected = select(name, layers);
      if (!selected) continue;
      let tool = selected.definition;
      if ('resolve' in tool) {
        if (resourceId === undefined) continue;
        tool = tool.resolve(resourceId, get);
        assertAccess(tool);
      }
      if (tool.name !== name) throw new Error('Tool binding changed its registered name: ' + name);
      const allowed = () => resourceId === undefined || get('harnessToolPolicy')?.(resourceId, tool) === true;
      if (!allowed()) continue;
      available.push({
        ...tool,
        binding: Object.freeze({
          fiber: selected.fiber,
          signal: selected.signal,
          available: () => select(name) === selected,
          allowed,
        }),
      });
    }
    return available;
  }
}

export default {
  provide: ['harnessTools'],
  apply(ctx) {
    ctx.provide('harnessTools', Service.track(new ToolRegistry()));
  },
} satisfies Plugin.Object;
