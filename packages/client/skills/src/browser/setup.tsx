import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { skillEndpoints } from '@mini-harness/skills/endpoints';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import type { Context } from 'mini-harness/cordis';
import { IconButton } from '@mini-harness/ui-components';

const setup = (ctx: Context) => {
  ctx.locale.register('skills', { en, zh });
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
      const skills = await remoteCall(
        ctx,
        skillEndpoints.list,
        { id: workspaceId, ...(sessionId ? { sessionId } : {}) },
        refresh,
      );
      if (refresh.aborted) return;
      for (const skill of skills)
        commands.push(
          ctx.miniComposer.command({
            name: 'skill:' + skill.name,
            aliases: [skill.name],
            description: skill.description,
            group: { en: 'Skill', zh: '技能' },
          }),
        );
    } catch (error) {
      if (!refresh.aborted) ctx.emit('conversation/feedback', error);
    }
    if (!refresh.aborted) onReady?.();
  }

  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { selection },
      choose: () => {
        void update(() => ctx.miniComposer.insert('/skill:'));
      },
    }),
    function SkillPicker({ signal, useSelection, choose, t }) {
      const available = useSelection((value) => Boolean(value.workspaceId));
      return (
        <IconButton
          name="skills"
          label={t('chooseSkill')}
          hidden={!available}
          onClick={() => {
            if (!signal.aborted) choose();
          }}
        />
      );
    },
    'skills',
  );
  ctx.miniSlots.register('conversation.composer', View, { key: 'skills' });
  ctx.miniProjections.register('plugins', { sync: () => update() });
  ctx.on('selection/changed', () => void update());
  void update();
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
