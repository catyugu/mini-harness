import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { skillEndpoints } from '@mini-harness/skills/endpoints';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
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
    ctx.fiber,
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
  });
  update();

  const View = ctx.miniSlots.bind(
    (owner: Observable<SlotProps<'conversation.input.left'>>, signal) => {
      const listing = resources.follow(
        {
          getSnapshot: () => {
            const { workspaceId, scope } = owner.getSnapshot();
            if (workspaceId)
              return { workspaceId, sessionId: scope.kind === 'session' ? scope.sessionId : undefined };
          },
          subscribe: owner.subscribe,
        },
        signal,
      );
      return {
        choose() {
          const { workspaceId, scope } = owner.getSnapshot();
          void listing.refresh().then(
            () => {
              if (!signal.aborted && owner.getSnapshot().workspaceId === workspaceId)
                ctx.miniComposer.forScope(scope, signal, workspaceId).insert('/skill:');
            },
            (error) => {
              if (!signal.aborted) ctx.logger.warn(error);
            },
          );
        },
      };
    },
    function SkillPicker({ workspaceId, choose, t }) {
      return <IconButton name="skills" label={t('chooseSkill')} hidden={!workspaceId} onClick={choose} />;
    },
    'skills',
  );
  ctx.miniSlots.register('conversation.input.left', View, { id: 'skills' });
  ctx.miniProjections.register('plugins', { sync: () => resources.invalidate() });
};
export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  provide: [],
  apply: setup,
};
