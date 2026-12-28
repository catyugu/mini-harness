import assert from 'node:assert/strict';
import test from 'node:test';
import { Type } from 'typebox';
import { defineTool } from '@mini-harness/tools';
import { executeToolCalls, scheduleTools } from '../src/index.ts';
import toolsPlugin from '@mini-harness/tool-registry';
import { selectTool, withTestContext } from '@mini-harness/test-support';

const call = (id: string, name: string) => ({ type: 'toolCall' as const, id, name, arguments: {} });

test('a concurrent cancellation does not hide a genuine tool failure', () =>
  withTestContext([toolsPlugin], async (ctx) => {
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
    ctx.harnessTools.register(tool);
    const states: string[] = [];
    await executeToolCalls(
      [call('one', 'fail'), call('two', 'fail')],
      new Map([[tool.name, selectTool(ctx.harnessTools.list(), tool.name)]]),
      {
        signal: controller.signal,
        bind: () => async (result) => {
          states.push(result.state);
        },
      },
      scheduleTools,
    );
    assert.deepEqual(states, ['error', 'skipped']);
  }));

test('a fatal pipeline failure stops dispatch and drains active calls', () =>
  withTestContext([toolsPlugin], async (ctx) => {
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
    ctx.harnessTools.register(tool);
    const tools = new Map([[tool.name, selectTool(ctx.harnessTools.list(), tool.name)]]);
    const calls = Array.from({ length: 18 }, (_, index) => call(String(index), 'parallel'));
    const started: string[] = [];
    let drained = 0;
    await assert.rejects(
      executeToolCalls(
        calls,
        tools,
        {
          signal: new AbortController().signal,
          update(call) {
            started.push(call.id);
          },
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
  }));
