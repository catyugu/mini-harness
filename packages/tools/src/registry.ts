import { ScopedLayers, scopeOf, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import { toolNamePattern } from '@mini-harness/llm/vocabulary';
import { Service, type Context } from 'mini-harness/cordis';
import {
  type ToolDefinition,
  type ResolvedTool,
  type ToolPort,
  type ToolFactory,
  type ToolSelection,
} from './api.ts';
function assertAccess(tool: ToolDefinition) {
  if (tool.access !== 'normal' && tool.access !== 'always')
    throw new Error('Tool must declare its access: ' + tool.name);
}

interface ToolRegistration {
  definition: ToolDefinition | ToolFactory;
  owner: Context;
  signal: AbortSignal;
}

export class ToolRegistry implements ToolPort {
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

  private selected(name: string, scope: ScopeKey | undefined, resourceId: string | undefined) {
    for (const layer of this.tools.chain(scope)) {
      const candidate = layer.get(name);
      if (!candidate || candidate.signal.aborted) continue;
      const { definition } = candidate;
      if (!('resolve' in definition)) return { candidate, resolve: () => definition };
      if (resourceId !== undefined && (definition.visible?.(resourceId) ?? true))
        return { candidate, resolve: (caller: Context) => definition.resolve(resourceId, caller) };
    }
  }

  list(selection: ToolSelection = {}) {
    const caller = Service.caller(this);
    const scope = selection.scope === 'global' ? undefined : (selection.scope ?? scopeOf(caller));
    const { resourceId } = selection;
    const names = new Set(
      this.tools
        .chain(scope)
        .reverse()
        .flatMap((layer) => [...layer.keys()]),
    );
    const available: ResolvedTool[] = [];
    for (const name of names) {
      const selected = this.selected(name, scope, resourceId);
      if (!selected) continue;
      const { owner, signal } = selected.candidate;
      const tool = selected.resolve(caller);
      assertAccess(tool);
      if (tool.name !== name) throw new Error('Tool binding changed its registered name: ' + name);
      const allowed = () =>
        resourceId === undefined || caller.get('harnessToolPolicy')?.(resourceId, tool) === true;
      if (allowed()) {
        available.push({
          ...tool,
          binding: {
            provider: owner,
            signal,
            available: () => this.selected(name, scope, resourceId)?.candidate === selected.candidate,
            allowed,
          },
        });
      }
    }
    return available;
  }
}
