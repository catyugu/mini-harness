import assert from 'node:assert/strict';
import test from 'node:test';
import { Type } from 'typebox';
import { defineTool } from '../src/api.ts';
import { executeTools } from '../src/execution.ts';
import { ToolRegistry } from '../src/registry.ts';
import { Context, Service } from 'mini-harness/cordis';
import type { ToolDefinition } from '../src/api.ts';

const registered = (tool: ToolDefinition) => {
  const ctx = new Context();
  ctx.provide('harnessTools', Service.track(new ToolRegistry()));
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
  await executeTools([call('one', 'fail'), call('two', 'fail')], registered(tool), {
    signal: controller.signal,
    async deliver(result) {
      states.push(result.state);
    },
  });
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
  const tools = registered(tool);
  const calls = Array.from({ length: 18 }, (_, index) => call(String(index), 'parallel'));
  const started: string[] = [];
  let drained = 0;
  await assert.rejects(
    executeTools(calls, tools, {
      signal: new AbortController().signal,
      start(call) {
        started.push(call.id);
        return undefined;
      },
      update() {},
      async deliver(result, signal) {
        if (result.toolCallId === '0') throw new Error('Log write failed');
        await new Promise<void>((resolve) => {
          if (signal.aborted) return resolve();
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        drained++;
      },
    }),
    /Log write failed/,
  );
  assert.equal(started.length, 16);
  assert.equal(drained, 15);
});

test('a failing concurrency predicate produces a tool result without aborting the batch', async () => {
  const tool = defineTool({
    name: 'bad-predicate',
    access: 'always',
    description: 'Fail during admission',
    parameters: Type.Object({}),
    isConcurrencySafe() {
      throw new Error('Independent admission failure');
    },
    async execute() {
      assert.fail('Rejected tool must not execute');
    },
  });
  const states: string[] = [];
  await executeTools([call('one', tool.name), call('two', tool.name)], registered(tool), {
    signal: new AbortController().signal,
    async deliver(result) {
      states.push(result.state);
    },
  });
  assert.deepEqual(states, ['error', 'error']);
});
