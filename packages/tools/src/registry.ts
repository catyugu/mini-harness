import { ScopedLayers, scopeOf } from '@mini-harness/plugin-api/scopes';
import { toolNamePattern } from '@mini-harness/llm/vocabulary';
import { Service, type Context, type Plugin } from '@catyugu/mini-harness/cordis';
import {
  type ToolDefinition,
  type ResolvedTool,
  type ToolPort,
  type ToolFactory,
  type ToolSelection,
} from './index.ts';
function assertAccess(tool: ToolDefinition) {
  if (tool.access !== 'normal' && tool.access !== 'always')
    throw new Error('Tool must declare its access: ' + tool.name);
}

interface ToolRegistration {
  definition: ToolDefinition | ToolFactory;
  owner: Context;
  signal: AbortSignal;
}

class ToolRegistry implements ToolPort {
  private readonly tools = new ScopedLayers<ToolRegistration>();

  register(definition: ToolDefinition | ToolFactory, provider?: Context) {
    const target = Service.caller(this);
    const owner = provider ?? target;
    const scope = scopeOf(target);
    const { name } = definition;
    if ('execute' in definition) assertAccess(definition);
    if (!toolNamePattern.test(name)) throw new Error('Invalid tool name: ' + name);
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, owner.fiber.signal, target.fiber.signal]);
    const entry = { definition, owner, signal };
    const install = () => {
      const remove = this.tools.add(scope, name, entry);
      return () => {
        remove();
        lifetime.abort(new DOMException('Tool is no longer available: ' + name, 'AbortError'));
      };
    };
    return target.effect(() => (target.fiber === owner.fiber ? install() : owner.effect(install)));
  }

  private selected(name: string, { scope, resourceId }: ToolSelection, caller: Context) {
    for (const layer of this.tools.chain(scope)) {
      const candidate = layer.get(name);
      if (!candidate || candidate.signal.aborted) continue;
      const { definition } = candidate;
      if (
        !('resolve' in definition) ||
        (resourceId !== undefined && (definition.visible?.(resourceId, caller) ?? true))
      )
        return candidate;
    }
  }

  list(selection: ToolSelection = {}) {
    const caller = Service.caller(this);
    selection = { scope: scopeOf(caller), ...selection };
    const names = new Set(
      this.tools
        .chain(selection.scope)
        .reverse()
        .flatMap((layer) => [...layer.keys()]),
    );
    const available: ResolvedTool[] = [];
    for (const name of names) {
      const selected = this.selected(name, selection, caller);
      if (!selected) continue;
      const { definition, owner, signal } = selected;
      const tool = 'resolve' in definition ? definition.resolve(selection.resourceId!, caller) : definition;
      if ('resolve' in definition) assertAccess(tool);
      if (tool.name !== name) throw new Error('Tool binding changed its registered name: ' + name);
      const allowed = () =>
        selection.resourceId === undefined ||
        caller.get('harnessToolPolicy')?.(selection.resourceId, tool) === true;
      if (allowed()) {
        available.push({
          ...tool,
          binding: {
            provider: owner,
            signal,
            available: () => this.selected(name, selection, caller) === selected,
            allowed,
          },
        });
      }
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
