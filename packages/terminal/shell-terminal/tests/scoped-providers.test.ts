import {
  scopeComposition,
  toolRecords,
  sendRun,
  expectPresent,
  writePlugin,
  fixture,
} from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const providerFixture = new URL('./scoped-providers.js', import.meta.url).href;

test('native file and shell tools use scoped file and process services without changing siblings', async (t) => {
  const { app, paths, request } = await fixture(t, ({ messages }) => {
    const last = expectPresent(messages.at(-1), 'model input');
    if (last.content.startsWith('[agent ')) return 'Observed child update';
    if (last.role === 'tool') return 'Completed';
    if (last.content.startsWith('read')) return { tool: 'read', args: { path: 'note.txt' } };
    return { tool: 'shell', args: { command: 'requested command' } };
  });
  const applicationWorkspace = app.runtime.ctx.harnessWorkspaces.get(
    expectPresent(app.runtime.ctx.harnessWorkspaces.defaultId, 'default workspace'),
  ).path;
  writeFileSync(join(applicationWorkspace, 'note.txt'), 'application file');
  writeFileSync(join(paths.home, 'scoped.txt'), 'scoped file');
  const applicationProcessEntry = writePlugin(
    paths.plugins,
    'application-process',
    `
import { processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessProcess"];
export const apply = (ctx) => { ctx.provide('harnessProcess', processProvider('application process')); };
`,
  );
  const scopedEnvironmentEntry = writePlugin(
    paths.plugins,
    'scoped-environment',
    `
import { fileProvider, processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessFileAccess","harnessProcess"];
export const apply = (ctx) => {
  ctx.provide('harnessFileAccess', fileProvider('note.txt', ${JSON.stringify(join(paths.home, 'scoped.txt'))}));
  ctx.provide('harnessProcess', processProvider('parent process'));
};
`,
  );
  const scopedProcessEntry = writePlugin(
    paths.plugins,
    'scoped-process',
    `
import { processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessProcess"];
export const apply = (ctx) => { ctx.provide('harnessProcess', processProvider('scoped process')); };
`,
  );
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  await request.configure([
    { id: 'terminal', disabled: false },
    { id: 'process', disabled: true },
    {
      insert: [{ ...applicationProcessEntry, disabled: false }],
    },
    scopeComposition({
      ['session:' + parent.id]: {
        isolate: { harnessFileAccess: true, harnessProcess: true },
        config: [{ ...scopedEnvironmentEntry, disabled: false }],
      },
      ['session:' + child.id]: {
        isolate: { harnessProcess: true },
        config: [{ ...scopedProcessEntry, disabled: false }],
      },
    }),
  ]);
  const preview = (id: string) =>
    request('/workspaces/' + parent.workspaceId + '/files/preview?path=note.txt&sessionId=' + id);
  assert.equal(
    (await preview(parent.id)).body.text,
    'scoped file',
    'HTTP inspection prepares the lazy scope',
  );
  assert.equal((await preview(sibling.id)).body.text, 'application file');
  const lastTool = (id: string) =>
    expectPresent(toolRecords(app.runtime.ctx.harnessConversation.history(id).timeline).at(-1), 'tool result')
      .content;
  await sendRun(app.runtime.ctx, child.id, 'read in inherited scope');
  assert.match(JSON.stringify(lastTool(child.id).content), /scoped file/);
  await sendRun(app.runtime.ctx, sibling.id, 'read in sibling');
  assert.match(JSON.stringify(lastTool(sibling.id).content), /application file/);
  for (const [id, expected] of [
    [parent.id, 'parent process'],
    [child.id, 'scoped process'],
    [sibling.id, 'application process'],
  ] as const) {
    await sendRun(app.runtime.ctx, id, 'shell execution');
    assert.deepEqual((await request('/approvals')).body, []);
    assert.equal(lastTool(id).state, 'finished');
    assert.match(JSON.stringify(lastTool(id).content), new RegExp(expected));
  }
});
