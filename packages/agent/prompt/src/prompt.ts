import { Service, type Context } from 'mini-harness/cordis';
import { ScopedLayers, scopeOf } from '@mini-harness/plugin-api/scopes';
import type { PromptPort, PromptContext, PromptSection } from './api.ts';

export class Prompt implements PromptPort {
  private readonly sections = new ScopedLayers<{
    context: Context;
    section: PromptSection;
    signal: AbortSignal;
  }>();

  register(section: PromptSection, provider?: Context) {
    const caller = Service.caller(this);
    const context = provider ?? caller;
    const { id, order = 500, priority = 0, render } = section;
    const install = () => {
      const lifetime = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, caller.fiber.signal, context.fiber.signal]);
      const remove = this.sections.add(scopeOf(caller), context.fiber.uid + '/' + id, {
        context,
        signal,
        section: { id, order, priority, render },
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
    const sections = new Map<string, { context: Context; section: PromptSection; signal: AbortSignal }>();
    for (const layer of this.sections.chain(scope)) {
      const candidates = [...layer.values()].filter(
        ({ signal, section }) => !signal.aborted && !sections.has(section.id),
      );
      candidates.sort((a, b) => (b.section.priority ?? 0) - (a.section.priority ?? 0));
      for (const item of candidates) {
        const current = sections.get(item.section.id);
        if (!current) sections.set(item.section.id, item);
        else if (current.section.priority === item.section.priority)
          throw new Error('Conflicting prompt section priority: ' + item.section.id);
      }
    }
    const parts: string[] = [];
    const { signal, ...input } = context;
    for (const { context: owner, section, signal: registration } of [...sections.values()].sort(
      (a, b) => (a.section.order ?? 0) - (b.section.order ?? 0) || a.section.id.localeCompare(b.section.id),
    )) {
      signal.throwIfAborted();
      const text = await owner.fiber.run(
        (signal) => section.render({ ...input, signal }),
        AbortSignal.any([signal, registration]),
      );
      if (text?.trim()) parts.push(text);
    }
    return parts.join('\n\n');
  }
}
