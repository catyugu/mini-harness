import { parseArgs } from 'node:util';
import { addAbortSignal } from 'node:stream';
import type { Context } from 'mini-harness/cordis';
import type { ConversationExecutionPort, RunSubmission } from '@mini-harness/conversation-execution/api';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import { waitFor } from '@mini-harness/platform/wait';
import type { LaunchOptions } from '@mini-harness/plugin-api/profile';
import type { Sessions } from '@mini-harness/sessions/records';
import type { WorkspacePort } from '@mini-harness/workspaces/api';

function parseModel(value: string): NonNullable<RunSubmission['model']> {
  const separator = value.indexOf('/');
  if (separator <= 0 || separator === value.length - 1) throw new Error('--model requires <provider>/<id>');
  return { provider: value.slice(0, separator), id: value.slice(separator + 1) };
}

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
  harnessLaunch: LaunchOptions;
  harnessState: { paths: Paths };
  harnessWorkspaces: WorkspacePort;
  harnessSessions: Sessions;
  harnessConversationExecution: ConversationExecutionPort;
};

export default {
  inject: [
    'harnessLaunch',
    'harnessState',
    'harnessWorkspaces',
    'harnessSessions',
    'harnessConversationExecution',
  ],
  apply(ctx: HeadlessContext) {
    const launch = ctx.harnessLaunch;
    if (!launch.interactive) return;
    ctx.on('harness/open', async () => {
      let exitCode = 0;
      try {
        const { values } = parseArgs({
          args: [...(launch.flags ?? [])],
          options: {
            help: { type: 'boolean', short: 'h' },
            prompt: { type: 'string' },
            model: { type: 'string' },
          },
        });
        if (values.help) {
          console.log(`Headless options:
  --prompt <text>        Send one prompt (defaults to reading piped stdin)
  --model <provider/id>  Use a configured model (defaults to the recent model)`);
        } else {
          const model = values.model === undefined ? undefined : parseModel(values.model);
          const message = await readPrompt(values.prompt, launch.signal);
          const { id: workspaceId } = ctx.harnessWorkspaces.register(ctx.harnessState.paths.cwd);
          const { id: sessionId } = await ctx.harnessSessions.create({ workspaceId });
          const execution = ctx.harnessConversationExecution;
          execution.send(sessionId, { message, ...(model ? { model } : {}), origin: { source: 'user' } });
          const task = execution.currentRun(sessionId);
          if (!task) throw new Error('No run started after submitting the prompt');
          await waitFor(task.result, launch.signal);
          const result = execution.result(sessionId, task.id);
          if (result?.answer === undefined) throw new Error('The run did not produce an assistant answer');
          console.log(result.answer);
        }
      } catch (error) {
        console.error('mini-harness:', error instanceof Error ? error.message : String(error));
        exitCode = 1;
      } finally {
        launch.shutdown(exitCode);
      }
    });
  },
};
