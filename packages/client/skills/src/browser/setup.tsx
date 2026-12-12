import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { skillEndpoints } from '@mini-harness/skills/endpoints';
import { en, zh } from './locale.ts';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button } from '@mini-harness/ui-primitives';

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
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  let resource = resources.source(undefined);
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
  ctx.effect(() => {
    let release = () => {};
    const select = () => {
      const next = resources.source(selection.scope());
      if (next === resource) return;
      const previous = release;
      resource = next;
      release = resource.subscribe(update);
      previous();
      update();
    };
    const unselect = selection.subscribe(select);
    select();
    return () => {
      unselect();
      release();
      for (const dispose of commands) dispose();
    };
  });

  ctx.miniSlots.inject('conversation.composer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer',
        id: 'skills',
        inject: () => ({
          hooks: { selection },
          choose: () => {
            const visit = selection.getSnapshot();
            const scope = selection.scope();
            if (!scope) return;
            void resources.refresh(scope).then(() => {
              if (selection.getSnapshot() === visit && !signal.aborted) ctx.miniComposer.insert('/skill:');
            });
          },
        }),
        locale: 'skills',
      },
      function SkillPicker({ signal, useSelection, choose, t }) {
        const available = useSelection((value) => Boolean(value.workspaceId));
        return (
          <Button
            icon="skills"
            label={t('chooseSkill')}
            hidden={!available}
            onClick={() => {
              if (!signal.aborted) choose();
            }}
          />
        );
      },
    ),
  );
  ctx.miniProjections.register('plugins', { sync: () => resources.invalidate() });
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
