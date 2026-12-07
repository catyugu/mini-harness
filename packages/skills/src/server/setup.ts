import type { Context } from 'mini-harness/cordis';
import type { PromptSection } from '@mini-harness/agent/prompt-api';
import type { InputContext } from '@mini-harness/conversation-execution/execution-events';
import type { Sessions } from '@mini-harness/sessions/records';
import { Type } from 'typebox';
import { defineTool } from '@mini-harness/tools/api';
import { SkillLoader, defaultSkillRoots, skillInstruction } from './loader.ts';

export function setup(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const loader = new SkillLoader(defaultSkillRoots(ctx.harnessState.paths.home), (path, error) =>
    ctx.logger.warn('Could not discover skill at %s: %s', path, String(error)),
  );
  ctx.provide('harnessSkills', loader);
  ctx.on('runs/prepare-input', async (content, { source, original, cwd, signal }: InputContext) => {
    if (source !== 'user') return;
    const invocation = await loader.invocation(cwd, original.userText);
    signal.throwIfAborted();
    if (!invocation) return;
    const [first, ...rest] = content;
    const instruction = { type: 'text' as const, text: invocation.instruction };
    // Keep text attachments appended to the original text during input preparation.
    if (first?.type === 'text' && first.text.startsWith(original.userText)) {
      const text = invocation.task + first.text.slice(original.userText.length);
      return text ? [{ ...first, text }, ...rest, instruction] : [...rest, instruction];
    }
    return [...content, instruction];
  });
  const skillPrompt: PromptSection = {
    id: 'skills',
    order: 400,
    render: ({ cwd }) => loader.prompt(typeof cwd === 'string' ? cwd : undefined),
  };
  ctx.effect(() => ctx.harnessPrompt.register(skillPrompt));
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'load_skill',
      resolve: (sessionId) =>
        defineTool({
          name: 'load_skill',
          tags: ['readOnly'],
          label: 'Load skill',
          description: 'Read the instructions for an available skill by name.',
          parameters: Type.Object(
            { name: Type.String({ minLength: 1, maxLength: 64 }) },
            { additionalProperties: false },
          ),
          async execute({ name }, { signal }) {
            signal.throwIfAborted();
            const skill = await loader.load(sessions.workspacePath(sessionId), name);
            signal.throwIfAborted();
            return {
              state: 'finished',
              content: [{ type: 'text', text: skillInstruction(skill) }],
              details: { skill: skill.name },
            };
          },
        }),
    }),
  );
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessSkills: Pick<SkillLoader, 'list'>;
  }
}
