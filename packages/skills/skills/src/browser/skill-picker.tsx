import type { SelectionPort } from '@mini-harness/session-selection/client';
import type { ComposerCommand } from '@mini-harness/conversation-composer/client';
import type { SkillInfo } from '../index.ts';
import { composerSlot } from '@mini-harness/conversation-view/client';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { en, zh } from './locale.ts';
import type { Context } from '@mini-harness/cordis';
import { Button } from '@mini-harness/ui-primitives';
import { ToolCard, toolView } from '@mini-harness/tool-presentation/frontend/browser';

function skillCommand({ name, description }: SkillInfo): ComposerCommand {
  return { name: 'skill:' + name, aliases: [name], description, group: { en: 'Skill', zh: '技能' } };
}

export const setup = (ctx: Context) => {
  const remote = ctx['remote.skills'];
  ctx.locale.register('skills', { en, zh });
  ctx.miniSlots.inject('conversation.tool-view', () =>
    ctx.miniSlots.register(
      { name: 'conversation.tool-view', key: 'load_skill', locale: 'skills' },
      function LoadSkill(props) {
        const args = toolView(props).arguments as Record<string, unknown> | undefined;
        return <ToolCard {...props} preview={typeof args?.name === 'string' ? args.name : undefined} />;
      },
    ),
  );
  const signal = ctx.fiber.signal;
  const selection = ctx.miniSelection;
  const resources = createResourceProvider(
    {
      key: ({ workspaceId, sessionId }: NonNullable<ReturnType<SelectionPort['scope']>>) =>
        JSON.stringify([workspaceId, sessionId]),
      load: ({ workspaceId, sessionId }, signal) =>
        remote.list({ id: workspaceId, ...(sessionId ? { sessionId } : {}) }, signal),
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
    commands = (skills ?? []).map((skill) => ctx.miniComposer.command(skillCommand(skill)));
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

  ctx.miniSlots.inject(composerSlot.name, () =>
    ctx.miniSlots.register(
      {
        name: composerSlot.name,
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
