import type { Paths } from '@mini-harness/environment';
import type { Context, Plugin } from '@mini-harness/cordis';
import type { PromptPort } from '@mini-harness/prompt';
import type { InputContext } from '@mini-harness/run-hooks';
import type { Sessions } from '@mini-harness/sessions';
import { Type } from 'typebox';
import { defineTool } from '@mini-harness/tools';
import { SkillLoader, defaultSkillRoots, skillInstruction } from './loader.ts';

export default {
  inject: ['harnessState', 'harnessSessions', 'harnessTools', 'harnessPrompt'],
  provide: ['harnessSkills'],
  apply(
    ctx: Pick<Context, 'logger' | 'provide' | 'on' | 'harnessTools'> & {
      harnessSessions: Pick<Sessions, 'workingDirectory'>;
      harnessState: { paths: Pick<Paths, 'home'> };
      harnessPrompt: Pick<PromptPort, 'register'>;
    },
  ) {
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
      if (first?.type === 'text' && first.text.startsWith(original.userText)) {
        const text = invocation.task + first.text.slice(original.userText.length);
        return text ? [{ ...first, text }, ...rest, instruction] : [...rest, instruction];
      }
      return [...content, instruction];
    });
    ctx.harnessPrompt.register({
      id: 'skills',
      order: 400,
      render: ({ cwd }) => loader.prompt(cwd),
    });
    ctx.harnessTools.register({
      name: 'load_skill',
      resolve: (sessionId) =>
        defineTool({
          name: 'load_skill',
          access: 'always',
          label: 'Load skill',
          description: 'Read the instructions for an available skill by name.',
          parameters: Type.Object(
            { name: Type.String({ minLength: 1, maxLength: 64 }) },
            { additionalProperties: false },
          ),
          async execute({ name }, { signal }) {
            signal.throwIfAborted();
            const skill = await loader.load(ctx.harnessSessions.workingDirectory(sessionId), name);
            signal.throwIfAborted();
            return {
              state: 'finished',
              content: [{ type: 'text', text: skillInstruction(skill) }],
            };
          },
        }),
    });
  },
} satisfies Plugin.Object;
