import { useSyncExternalStore } from 'react';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import { workspaceRoute } from '@mini-harness/client-workspaces/browser/route';
import { IconButton } from '@mini-harness/ui-components';

const setup = (ctx: Context) => {
  const signal = ctx.fiber.signal;
  const selection = ctx.miniSelection;
  let request: AbortController | undefined;
  let commands: (() => void | Promise<void>)[] = [];

  async function update(onReady?: () => void) {
    const scope = selection.scope();
    request?.abort();
    request = new AbortController();
    const refresh = AbortSignal.any([signal, selection.signal, request.signal]);
    const previous = commands;
    commands = [];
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
          ctx.miniComposer.command({
            name: 'skill:' + skill.name,
            aliases: [skill.name],
            description: skill.description,
            group: 'Skill',
          }),
        );
    } catch (error) {
      if (!refresh.aborted) ctx.emit('conversation/feedback', error);
    }
    if (!refresh.aborted) onReady?.();
  }

  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const hasWorkspace = () => selection.scope() !== undefined;
  ctx.miniSlots.register(
    'conversation.composer',
    function SkillPicker({ signal }) {
      const available = useSyncExternalStore(subscribeSelection, hasWorkspace);
      return (
        <IconButton
          name="skills"
          label="Choose skill"
          hidden={!available}
          onClick={() => {
            if (!signal.aborted) void update(() => ctx.miniComposer.insert('/skill:'));
          }}
        />
      );
    },
    { key: 'skills' },
  );
  ctx.miniProjections.register('plugins', { sync: () => update() });
  ctx.on('selection/changed', () => void update());
  void update();
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots'],
  provide: [],
  apply: setup,
};
