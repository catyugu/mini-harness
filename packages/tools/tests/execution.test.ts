import assert from 'node:assert/strict';
import test from 'node:test';
import { Type } from 'typebox';
import { defineTool } from '../src/index.ts';
import { executeToolCalls, scheduleTools } from '../src/execution.ts';
import toolsPlugin from '../src/registry.ts';
import { Context } from '@mini-harness/cordis';
import type { ToolDefinition } from '../src/index.ts';

const registered = async (tool: ToolDefinition) => {
  const ctx = new Context();
  await ctx.plugin(toolsPlugin);
  const registry = ctx.harnessTools;
  registry.register(tool);
  return new Map(registry.list().map((tool) => [tool.name, tool]));
};

const call = (id: string, name: string) => ({ type: 'toolCall' as const, id, name, arguments: {} });

test('a concurrent cancellation does not hide a genuine tool failure', async () => {
  const controller = new AbortController();
  const tool = defineTool({
    name: 'fail',
    access: 'always',
    description: 'Fail independently of cancellation',
    parameters: Type.Object({}),
    async execute() {
      controller.abort(new Error('Stopped by test'));
      throw new Error('Independent failure');
    },
  });
  const states: string[] = [];
  await executeToolCalls(
    [call('one', 'fail'), call('two', 'fail')],
    await registered(tool),
    {
      signal: controller.signal,
      bind: () => async (result) => {
        states.push(result.state);
      },
    },
    scheduleTools,
  );
  assert.deepEqual(states, ['error', 'skipped']);
});

test('a fatal pipeline failure stops dispatch and drains active calls', async () => {
  const tool = defineTool({
    name: 'parallel',
    access: 'always',
    description: 'Parallel',
    parameters: Type.Object({}),
    isConcurrencySafe: () => true,
    async execute() {
      return { state: 'finished', content: [] };
    },
  });
  const tools = await registered(tool);
  const calls = Array.from({ length: 18 }, (_, index) => call(String(index), 'parallel'));
  const started: string[] = [];
  let drained = 0;
  await assert.rejects(
    executeToolCalls(
      calls,
      tools,
      {
        signal: new AbortController().signal,
        start(call) {
          started.push(call.id);
          return undefined;
        },
        update() {},
        bind: () => async (result, signal) => {
          if (result.toolCallId === '0') throw new Error('Log write failed');
          await new Promise<void>((resolve) => {
            if (signal.aborted) return resolve();
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          drained++;
        },
      },
      scheduleTools,
    ),
    /Log write failed/,
  );
  assert.equal(started.length, 16);
  assert.equal(drained, 15);
});
