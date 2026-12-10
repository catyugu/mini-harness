import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { skillEndpoints } from '@mini-harness/skills/endpoints';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import type { Context } from 'mini-harness/cordis';
import { IconButton } from '@mini-harness/ui-components';

const setup = (ctx: Context) => {
  ctx.locale.register('skills', { en, zh });
  const signal = ctx.fiber.signal;
  const selection = ctx.miniSelection;
  const resources = createResourceProvider(
    {
      key: ({ workspaceId, sessionId }: { workspaceId: string; sessionId: string | undefined }) =>
        JSON.stringify([workspaceId, sessionId]),
      load: ({ workspaceId, sessionId }, signal) =>
        remoteCall(
          ctx,
          skillEndpoints.list,
          { id: workspaceId, ...(sessionId ? { sessionId } : {}) },
          signal,
        ),
    },
    signal,
    (error) => ctx.logger.error(error),
  );
  const resource = resources.follow(
    { getSnapshot: () => selection.scope(), subscribe: selection.subscribe },
    signal,
  );
  let commands: (() => void)[] = [];
  let previous: ReturnType<typeof resource.getSnapshot>['data'];
  const update = () => {
    const skills = resource.getSnapshot().data;
    if (previous === skills) return;
    previous = skills;
    for (const dispose of commands) dispose();
    commands = (skills ?? []).map((skill) =>
      ctx.miniComposer.command({
        name: 'skill:' + skill.name,
        aliases: [skill.name],
        description: skill.description,
        group: { en: 'Skill', zh: '技能' },
      }),
    );
  };
  ctx.effect(() => resource.subscribe(update));
  ctx.effect(() => () => {
    for (const dispose of commands) dispose();
    return resources.dispose();
  });
  update();

  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { selection },
      choose: () => {
        const visit = selection.getSnapshot();
        void resource.refresh().then(() => {
          if (selection.getSnapshot() === visit && !signal.aborted) ctx.miniComposer.insert('/skill:');
        });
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
  ctx.miniProjections.register('plugins', { sync: () => resources.invalidate() });
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
