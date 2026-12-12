import { Service, type Context, type Plugin } from '@catyugu/mini-harness/cordis';
import { ScopedLayers, scopeOf } from '@mini-harness/plugin-api/scopes';
import type { PromptPort, PromptContext, PromptSection } from './index.ts';

type Section = Required<PromptSection> & { owner: Context; signal: AbortSignal };

class Prompt implements PromptPort {
  private readonly sections = new ScopedLayers<Section>();

  register(section: PromptSection, provider?: Context) {
    const caller = Service.caller(this);
    const context = provider ?? caller;
    const { id, order = 500, priority = 0, render } = section;
    const install = () => {
      const lifetime = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, caller.fiber.signal, context.fiber.signal]);
      const remove = this.sections.add(scopeOf(caller), context.fiber.uid + '/' + id, {
        owner: context,
        signal,
        id,
        order,
        priority,
        render,
      });
      return () => {
        remove();
        lifetime.abort();
      };
    };
    return caller.effect(() => (caller.fiber === context.fiber ? install() : context.effect(install)));
  }

  async build(context: PromptContext) {
    const scope = scopeOf(Service.caller(this));
    const sections = new Map<string, Section>();
    for (const layer of this.sections.chain(scope)) {
      const candidates = [...layer.values()].filter(({ signal, id }) => !signal.aborted && !sections.has(id));
      candidates.sort((a, b) => b.priority - a.priority);
      for (const item of candidates) {
        const current = sections.get(item.id);
        if (!current) sections.set(item.id, item);
        else if (current.priority === item.priority)
          throw new Error('Conflicting prompt section priority: ' + item.id);
      }
    }
    const parts: string[] = [];
    const { signal, ...input } = context;
    for (const { owner, render, signal: registration } of [...sections.values()].sort(
      (a, b) => a.order - b.order || a.id.localeCompare(b.id),
    )) {
      const text = await owner.fiber.run(
        (signal) => render({ ...input, signal }),
        AbortSignal.any([signal, registration]),
      );
      if (text?.trim()) parts.push(text);
    }
    return parts.join('\n\n');
  }
}

export default {
  provide: ['harnessPrompt'],
  apply(ctx) {
    ctx.provide('harnessPrompt', Service.track(new Prompt()));
  },
} satisfies Plugin.Object;
