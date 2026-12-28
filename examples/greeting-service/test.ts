import assert from 'node:assert/strict';
import { Context } from '@catyugu/mini-harness/cordis';
import registry from '@catyugu/mini-harness/tool-registry';
import { selectTool, withTestContext } from '@catyugu/mini-harness/test-support';
import { runTool } from '@catyugu/mini-harness/tool-invocation';
import * as greetings from './src/index.ts';
import { greetingFor } from './src/tool.ts';

await withTestContext([registry], async (ctx) => {
  assert.ok(ctx instanceof Context);
  await ctx.plugin(greetings, { prefix: 'Hello' });
  ctx.provide('harnessToolPolicy', () => true);
  const provider = await ctx.inject(['harnessTools', 'exampleGreeting'], (owner) => {
    owner.harnessTools.register(greetingFor('root', owner.exampleGreeting));
  });
  const caller = ctx.isolate('exampleSuffix');
  const tool = selectTool(caller.harnessTools.list('root'), 'scoped_greeting');
  assert.equal(ctx.harnessTools.list('child').length, 0);
  assert.deepEqual((await runTool(tool, 'first', {})).content, [{ type: 'text', text: 'Hello, root' }]);
  caller.provide('exampleSuffix', '!');
  assert.deepEqual((await runTool(tool, 'second', {})).content, [{ type: 'text', text: 'Hello, root!' }]);
  ctx.set('harnessToolPolicy', () => false);
  assert.deepEqual(caller.harnessTools.list('root'), []);
  assert.equal((await runTool(tool, 'denied', {})).state, 'denied');
  await provider.dispose();
  await assert.rejects(runTool(tool, 'stale', {}), /no longer available/);
});
