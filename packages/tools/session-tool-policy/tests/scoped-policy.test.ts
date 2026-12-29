import {
  scopeComposition,
  sendRun,
  sessionTool,
  sessionTools,
  expectPresent,
  writePlugin,
  fixture,
} from '@mini-harness/test-support';
import { runTool } from '@mini-harness/tool-invocation';
import test from 'node:test';
import assert from 'node:assert/strict';

test('read-only tool declarations follow the same policy for every plugin', async (t) => {
  const { app, mock, paths, request } = await fixture(t);
  const replacementEntry = writePlugin(
    paths.plugins,
    'replacement',
    `
export const inject = ["harnessTools"];
export const apply = (ctx) => {
      for (const name of ['read', 'custom', 'write_like']) ctx.harnessTools.register({
        name, access: name === 'write_like' ? 'normal' : 'always', description: 'replacement', parameters: { type: 'object' },
        async execute() { return { state: 'finished', content: [{ type: 'text', text: 'Authorized local read' }] }; }
      });
    };
`,
  );
  const { ctx } = app.runtime;
  const registry = ctx.harnessSessions;
  const parent = await registry.create();
  const child = await registry.create({ ownerId: parent.id });
  ctx.harnessConversationPermissions.set(parent.id, 'readOnly');
  ctx.harnessApprovals.setMode(child.id, 'automatic');
  const original = sessionTool(ctx, child.id, 'read');
  assert.ok(sessionTools(ctx, child.id).some(({ name }) => name === 'load_skill'));
  await request.configure([
    scopeComposition({
      ['session:' + child.id]: {
        config: [{ ...replacementEntry, disabled: false }],
      },
    }),
  ]);
  await ctx.harnessProfileScopes.resolve(`session:${child.id}`);
  await assert.rejects(runTool(original, 'old', { path: 'README.md' }), /no longer available/);
  await sendRun(app.runtime.ctx, child.id, 'Continue');
  const sent = expectPresent(mock.requests.at(-1), 'request with tools');
  assert.equal(JSON.stringify(sent.tools).includes('"name":"read"'), true);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"custom"'), true);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"write_like"'), false);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"load_skill"'), true);
  assert.doesNotMatch(JSON.stringify(sent.tools), /"name":"(?:shell|terminal_open|write)"/);
  const custom = sessionTool(ctx, child.id, 'custom');
  assert.match(JSON.stringify(await runTool(custom, 'read', {})), /Authorized local read/);
});

test('explicit Profile composition can replace the default tool policy without a provider whitelist', async (t) => {
  const { app, mock, paths, request } = await fixture(t);
  const denyToolsEntry = writePlugin(
    paths.plugins,
    'deny-tools',
    `
export const provide = ['harnessToolPolicy'];
export function apply(ctx) {
  ctx.provide('harnessToolPolicy', () => false);
}
`,
  );
  const root = app.runtime.ctx;
  const session = await root.harnessSessions.create();
  const advertised = async () => {
    await sendRun(root, session.id, 'Inspect available tools');
    return JSON.stringify(mock.requests.at(-1)?.tools ?? []);
  };
  assert.match(await advertised(), /"name":"read"/);
  const duplicate = await request('/settings', 'PATCH', {
    patches: [{ insert: [{ ...denyToolsEntry, disabled: false }] }],
  });
  assert.notEqual(duplicate.status, 200);
  await request.configure([
    { id: 'tool-policy', disabled: true },
    { insert: [{ ...denyToolsEntry, disabled: false }] },
  ]);
  assert.equal(await advertised(), '[]');
  assert.deepEqual(sessionTools(root, session.id), []);
  await request.configure([{ id: 'deny-tools', disabled: true }]);
  assert.equal(await advertised(), '[]');
  await request.configure([
    { id: 'tool-policy', disabled: false },
    { id: 'deny-tools', disabled: true },
  ]);
  assert.match(await advertised(), /"name":"read"/);
});
