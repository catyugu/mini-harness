import { Service, type Fiber, type Plugin } from '@mini-harness/cordis';
import { ScopedLayers, scopeOf } from '@mini-harness/scopes';
import type { PromptPort, PromptContext, PromptSection } from '@mini-harness/prompt';

type Section = Required<PromptSection> & { owner: Fiber; signal: AbortSignal };

class Prompt implements PromptPort {
  private readonly sections = new ScopedLayers<Section>();

  register(section: PromptSection, fiber?: Fiber) {
    const caller = Service.caller(this);
    const callerSignal = Service.callerSignal(this);
    callerSignal.throwIfAborted();
    const owner = fiber ?? caller.fiber;
    const { id, order = 500, priority = 0, render } = section;
    const install = () => {
      const lifetime = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, callerSignal, owner.signal]);
      const remove = this.sections.add(scopeOf(caller), owner.uid + '/' + id, {
        owner,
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
    return caller.effect(() => (caller.fiber === owner ? install() : owner.effect(install)));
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
      (a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )) {
      const text = await owner.run(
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
