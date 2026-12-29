import { scopeComposition, sendRun, expectPresent, fixture, writePlugin } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';

test('prompt contributions coexist, override within a session tree and are removed with their plugins', async (t) => {
  const prompts = new Map<string, string>();
  const { app, paths, request } = await fixture(t, ({ messages }) => {
    const input = messages.at(-1);
    const system = messages.find(({ role }) => role === 'system');
    if (input?.role === 'user' && system) prompts.set(input.content, system.content);
    return 'Mock response';
  });
  const appPromptEntry = writePlugin(
    paths.plugins,
    'app-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'workspace-status', order: 600, render: () => '[App status]' });
    ctx.harnessPrompt.register({ id: 'base', order: 0, render: () => '[Custom base]' });
    ctx.harnessPrompt.register({ id: 'Plan', order: 550, render: async ({ tools }) => tools.some(({ name }) => name === 'load_skill') ? '[Plan]' : undefined });
  };
`,
  );
  const morePromptEntry = writePlugin(
    paths.plugins,
    'more-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'extra', order: 550, render: () => '[Extra]' });
  };
`,
  );
  const childPromptEntry = writePlugin(
    paths.plugins,
    'child-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'workspace-status', order: 600, render: () => '[Child status]' });
  };
`,
  );
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  async function prompt(id: string) {
    const input = 'Inspect prompt for ' + id;
    await sendRun(app.runtime.ctx, id, input);
    return expectPresent(prompts.get(input), 'system message');
  }
  await request.configure([
    { insert: [{ ...appPromptEntry, disabled: false }] },
    { insert: [{ ...morePromptEntry, disabled: false }] },
    scopeComposition({
      ['session:' + parent.id]: {
        config: [{ ...childPromptEntry, disabled: false }],
      },
    }),
  ]);
  const contributions = (text: string) =>
    text.split('\n').filter((line) => /^\[(Plan|Extra|Child status|App status)\]$/.test(line));
  assert.deepEqual(contributions(await prompt(child.id)), ['[Plan]', '[Extra]', '[Child status]']);
  const siblingPrompt = await prompt(sibling.id);
  assert.deepEqual(contributions(siblingPrompt), ['[Plan]', '[Extra]', '[App status]']);
  assert.match(siblingPrompt, /^\[Custom base\]/);
  assert.doesNotMatch(siblingPrompt, /You are mini-harness/);
  await request.configure([
    { id: 'more-prompt', disabled: true },
    scopeComposition({ ['session:' + parent.id]: null }),
  ]);
  assert.deepEqual(contributions(await prompt(child.id)), ['[Plan]', '[App status]']);
});
