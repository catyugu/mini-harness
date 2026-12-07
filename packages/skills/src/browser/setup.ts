import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import { workspaceRoute } from '@mini-harness/workspaces/browser/route';
import { iconButton } from '@mini-harness/ui-primitives/primitives';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const selection = ctx.miniSelection;
  const button = iconButton('Choose skill', 'skills');
  let request: AbortController | undefined;
  let commands: (() => void | Promise<void>)[] = [];

  async function update(onReady?: () => void) {
    const scope = selection.scope();
    request?.abort();
    request = new AbortController();
    const refresh = AbortSignal.any([signal, selection.signal, request.signal]);
    const previous = commands;
    commands = [];
    button.hidden = !scope;
    await Promise.all(previous.map((dispose) => dispose()));
    if (!scope || refresh.aborted) return;
    const { workspaceId, sessionId } = scope;
    try {
      const query = sessionId ? '?' + new URLSearchParams({ sessionId }) : '';
      const skills = await browserRequest<{ name: string; description: string }[]>(
        ctx,
        workspaceRoute(workspaceId, '/skills') + query,
        { signal: refresh },
      );
      if (refresh.aborted) return;
      for (const skill of skills)
        commands.push(
          ctx.effect(() =>
            ctx.miniComposer.command({
              name: 'skill:' + skill.name,
              aliases: [skill.name],
              description: skill.description,
              group: 'Skill',
            }),
          ),
        );
    } catch (error) {
      if (!refresh.aborted) ctx.emit('conversation/feedback', error);
    }
    if (!refresh.aborted) onReady?.();
  }

  button.hidden = true;
  button.onclick = () => void update(() => ctx.miniComposer.insert('/skill:'));
  ctx.effect(() => ctx.miniSlots.register('conversation.composer', button));
  ctx.effect(() => ctx.miniProjections.register('plugins', { sync: () => update() }));
  selection.subscribe(() => void update(), signal);
  void update();
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots'],
  provide: [],
  apply: setup,
};
