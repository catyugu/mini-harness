import { addAbortSignal } from 'node:stream';
import type { Context } from '@mini-harness/cordis';
import type { ConversationPort } from '@mini-harness/conversation';
import type { RunSubmission } from '@mini-harness/conversation-submission';
import type { Paths } from '@mini-harness/environment';
import { waitFor } from '@mini-harness/abort-wait';
import type { CliDeclaration } from '@mini-harness/profile';
import type { Sessions } from '@mini-harness/sessions';
import type { WorkspacePort } from '@mini-harness/workspaces';

function parseModel(value: string): NonNullable<RunSubmission['model']> {
  const separator = value.indexOf('/');
  return { provider: value.slice(0, separator), id: value.slice(separator + 1) };
}

export const cli: CliDeclaration = {
  options: {
    prompt: {
      type: 'string',
      value: 'text',
      description: 'Send one prompt (defaults to reading piped stdin)',
    },
    model: {
      type: 'string',
      value: 'provider/id',
      description: 'Use a configured model (defaults to the recent model)',
    },
  },
  validate({ prompt, model }) {
    if (typeof model === 'string' && (model.indexOf('/') <= 0 || model.indexOf('/') === model.length - 1))
      return '--model requires <provider>/<id>';
    if (typeof prompt === 'string' && !prompt.trim()) return 'Provide a nonblank prompt with --prompt';
  },
};

async function readPrompt(prompt?: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (prompt === undefined && !process.stdin.isTTY) {
    const input = signal ? addAbortSignal(signal, process.stdin) : process.stdin;
    input.setEncoding('utf8');
    prompt = '';
    for await (const chunk of input) prompt += chunk;
  }
  if (!prompt?.trim()) throw new Error('Provide a prompt with --prompt or pipe it to stdin');
  return prompt;
}

type HeadlessContext = Context & {
  harnessState: { paths: Paths };
  harnessWorkspaces: WorkspacePort;
  harnessSessions: Sessions;
  harnessConversation: ConversationPort;
};

export default {
  inject: ['harnessLaunch', 'harnessState', 'harnessWorkspaces', 'harnessSessions', 'harnessConversation'],
  apply(ctx: HeadlessContext) {
    const launch = ctx.harnessLaunch;
    if (!launch.interactive) return;
    ctx.on('harness/open', async () => {
      let exitCode = 0;
      try {
        const { values } = launch;
        const model = typeof values.model === 'string' ? parseModel(values.model) : undefined;
        const message = await readPrompt(
          typeof values.prompt === 'string' ? values.prompt : undefined,
          launch.signal,
        );
        const { id: workspaceId } = ctx.harnessWorkspaces.register(ctx.harnessState.paths.cwd);
        const { id: sessionId } = await ctx.harnessSessions.create({ workspaceId });
        const execution = ctx.harnessConversation;
        execution.send(sessionId, { message, ...(model ? { model } : {}), origin: { source: 'user' } });
        const task = execution.currentRun(sessionId);
        if (!task) throw new Error('No run started after submitting the prompt');
        await waitFor(task.result, launch.signal);
        const result = execution.result(sessionId, task.id);
        if (result?.answer === undefined) throw new Error('The run did not produce an assistant answer');
        console.log(result.answer);
      } catch (error) {
        console.error('mini-harness:', error instanceof Error ? error.message : String(error));
        exitCode = 1;
      } finally {
        launch.shutdown(exitCode);
      }
    });
  },
};
