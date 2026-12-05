import { runTool } from '@mini-harness/tools/execution';
import { seedInboxPause, sendRun } from '../support/runs.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StreamEvent } from '@mini-harness/conversation-execution/stream';
import { realpath } from 'node:fs/promises';

test('enabled Shell runs consecutive commands without approval and respects read-only ancestry', async (t) => {
  const { app, mock, request, finish } = await fixture(t, ({ messages }) =>
    messages.filter(({ role }) => role === 'user').at(-1)?.content === 'Run twice' &&
    messages.filter(({ role }) => role === 'tool').length < 2
      ? { tool: 'shell', args: { command: 'echo permitted' } }
      : 'Done',
  );
  await app.runtime.configuration.update({ entries: { shell: { disabled: false } } });
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  await request('/sessions/' + session.id + '/runs', 'POST', { message: 'Run twice' });
  assert.equal((await finish(session.id)).body.run.state, 'completed');
  assert.deepEqual((await request('/shell/approvals')).body, []);
  const history = (await request('/sessions/' + session.id + '/history')).body.timeline;
  const results = history.filter((message: { role: string }) => message.role === 'toolResult');
  assert.equal(results.length, 2);
  assert.ok(
    results.every(
      (result: { details: { exitCode: number }; toolState: string }) =>
        result.details.exitCode === 0 && result.toolState === 'finished',
    ),
  );
  assert.equal(
    (await request('/sessions/' + session.id + '/permissions', 'PATCH', { permission: 'readOnly' })).status,
    200,
  );
  const child = ctx.harnessSessions.create({ parentId: session.id });
  ctx.harnessConversationPermissions.set(child.id, 'fullAccess');
  const advertised = async (id: string) => {
    await sendRun(ctx, id, 'Inspect available tools');
    return JSON.stringify(mock.requests.at(-1)?.tools ?? []);
  };
  for (const id of [session.id, child.id]) {
    const tools = await advertised(id);
    assert.match(tools, /"name":"read"/);
    assert.doesNotMatch(tools, /"name":"(?:shell|write)"/);
  }
  const sibling = ctx.harnessSessions.create();
  assert.match(await advertised(sibling.id), /"name":"shell"/);
  await app.runtime.configuration.update({ entries: { shell: { disabled: true } } });
  assert.doesNotMatch(await advertised(sibling.id), /"name":"shell"/);
  assert.equal((await request('/shell/approvals')).status, 404);
});

test('Shell preserves native workspace and environment', async (t) => {
  const { app, paths } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  await app.runtime.configuration.update({ entries: { shell: { disabled: false } } });
  const previous = process.env.MINI_HARNESS_TEST_ENV;
  process.env.MINI_HARNESS_TEST_ENV = 'native-environment';
  t.after(() => {
    if (previous === undefined) delete process.env.MINI_HARNESS_TEST_ENV;
    else process.env.MINI_HARNESS_TEST_ENV = previous;
  });
  const { id } = ctx.harnessSessions.create();
  const tool = expectPresent(
    ctx.harnessTools
      .list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) })
      .find(({ name }) => name === 'shell'),
    'shell',
  );
  const result = await runTool(tool, 'native-environment', {
    command: 'node -e "console.log(JSON.stringify([process.cwd(), process.env.MINI_HARNESS_TEST_ENV]))"',
  });
  assert.equal(result.state, 'finished');
  const [cwd, value] = JSON.parse(String(result.details?.stdout));
  assert.equal(await realpath(cwd), await realpath(paths.cwd));
  assert.equal(value, 'native-environment');
  if (process.platform === 'win32') {
    const name = '中文日本語.txt';
    writeFileSync(join(paths.cwd, name), '');
    const native = await runTool(tool, 'native-unicode', { command: 'chcp && where ' + name });
    assert.equal(native.state, 'finished');
    assert.match(String(native.details?.stdout), /65001/);
    assert.ok(String(native.details?.stdout).includes(name));
  }
});

test('independent shell calls use one task, retain output channels and do not duplicate process output', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  await app.runtime.configuration.update({
    entries: { shell: { disabled: false, config: { timeoutMs: 1000 } } },
  });
  const session = ctx.harnessSessions.create();
  ctx.harnessConversationPermissions.set(session.id, 'fullAccess');
  seedInboxPause(ctx.harnessSessions.log(session.id));
  const tool = ctx.harnessTools
    .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
    .find(({ name }) => name === 'start_background');
  assert.ok(tool);
  const command = 'node -e "setTimeout(() => console.log(\'task-output\'), 1500)"';
  const receipt = await runTool(tool, 'background-shell', {
    tool: 'shell',
    arguments: { command, timeoutMs: 30000 },
  });
  const id = String(receipt.details?.workId);
  const base = '/sessions/' + session.id + '/background';
  const [{ result }] = await waitUntil(
    async () => (await request(base)).body,
    (items) => items[0]?.state === 'completed',
  );
  assert.equal(result.details.exitCode, 0);
  assert.equal(result.details.timeoutMs, 30000);
  const { body: output } = await request(base + '/' + id + '/output');
  assert.match(
    output.chunks
      .filter(({ channel }: { channel: string }) => channel === 'stdout')
      .map(({ text }: { text: string }) => text)
      .join(''),
    /task-output/,
  );
  assert.doesNotMatch(JSON.stringify(result), /task-output/);
  await ctx.harnessSessions.delete([session.id]);
  assert.equal((await request(base)).status, 404);
});

test('foreground Shell streams live output and commits one final result', async (t) => {
  const command =
    "node -e \"console.log('live-shell-output');const timer=setInterval(()=>{if(require('node:fs').existsSync('release-shell-test')){clearInterval(timer);console.error('final-shell-output')}},20)\"";
  const { app, paths, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Done' : { tool: 'shell', args: { command, timeoutMs: 15000 } },
  );
  await app.runtime.configuration.update({ entries: { shell: { disabled: false } } });
  const { harnessConversationExecution: runs, harnessSessions: sessions } = app.runtime.plugins.ctx;
  const { id } = sessions.create();
  const events: StreamEvent[] = [];
  const work = sendRun(app.runtime.plugins.ctx, id, 'Stream shell output', (event) => events.push(event));
  const release = () => writeFileSync(join(paths.cwd, 'release-shell-test'), '');
  try {
    await waitUntil(
      () => runs.snapshot(id).records,
      (tools) => tools.some((tool) => tool.streams?.stdout?.includes('live-shell-output')),
    );
    const active = (await request('/sessions/' + id + '/history')).body;
    assert.match(active.records[0].streams.stdout, /live-shell-output/);
    assert.ok(
      events.some(
        (event) =>
          event.type === 'record-update' && event.operation === 'append' && event.channel === 'stdout',
      ),
    );
    release();
    assert.equal(await work, 'Done');
    const completed = (await request('/sessions/' + id + '/history')).body;
    assert.deepEqual(completed.records, []);
    const results = completed.timeline.filter((entry: { role?: string }) => entry.role === 'toolResult');
    assert.equal(results.length, 1);
    assert.deepEqual(results[0].details, { exitCode: 0, timeoutMs: 15000 });
    assert.match(JSON.stringify(results[0].content), /final-shell-output/);
  } finally {
    release();
    await work.catch(() => {});
  }
});

test('dangerous Shell commands require approval in Standard mode and expire without execution', async (t) => {
  const { app, paths, request } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  const session = ctx.harnessSessions.create();
  const tool = expectPresent(
    ctx.harnessTools
      .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
      .find(({ name }) => name === 'shell'),
    'shell enabled by default',
  );
  const target = join(paths.cwd, 'approval-target');
  mkdirSync(target);
  const command = process.platform === 'win32' ? 'rmdir /s /q approval-target' : 'rm -rf approval-target';
  const pending = () =>
    waitUntil(
      async () => (await request('/shell/approvals')).body,
      (items) => items.length === 1,
    );
  const run = (value = command) =>
    runTool(tool, 'risk', { command: value }, { signal: AbortSignal.timeout(5000) });

  const denied = runTool(tool, 'risk', { command }, { signal: AbortSignal.timeout(5000) });
  const [first] = await pending();
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, true);
  assert.equal(first.command, command);
  assert.equal(
    (await request('/shell/approvals', 'POST', { id: first.id, choice: 'fullAccess' })).status,
    400,
  );
  assert.ok(existsSync(target));
  await request('/shell/approvals', 'POST', { id: first.id, choice: 'deny' });
  assert.equal((await denied).state, 'denied');
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, false);
  assert.ok(existsSync(target));

  const background = expectPresent(
    ctx.harnessTools
      .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
      .find(({ name }) => name === 'start_background'),
    'background tool',
  );
  seedInboxPause(ctx.harnessSessions.log(session.id));
  const receipt = await runTool(background, 'background-approval', { tool: 'shell', arguments: { command } });
  const base = '/sessions/' + session.id + '/background';
  const workId = String(receipt.details?.workId);
  const [backgroundApproval] = await pending();
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, true);
  assert.equal(backgroundApproval.command, command);
  assert.ok(existsSync(target));
  await request('/shell/approvals', 'POST', { id: backgroundApproval.id, choice: 'deny' });
  const [retried] = await waitUntil(
    async () => (await request(base)).body,
    (items) => items[0]?.id === workId && items[0]?.state === 'completed',
  );
  assert.equal(retried.result.toolState, 'denied');
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, false);
  assert.deepEqual((await request('/shell/approvals')).body, []);
  assert.ok(existsSync(target));

  const allowed = run();
  const [second] = await pending();
  await request('/shell/approvals', 'POST', { id: second.id, choice: 'once' });
  assert.equal((await allowed).state, 'finished');
  assert.ok(!existsSync(target));

  mkdirSync(target);
  const remembered = run();
  const [third] = await pending();
  await request('/shell/approvals', 'POST', { id: third.id, choice: 'session' });
  assert.equal((await remembered).state, 'finished');
  assert.ok(!existsSync(target));

  mkdirSync(target);
  assert.equal((await run()).state, 'finished');
  assert.ok(!existsSync(target));

  const different = run(command + ' ');
  const [fourth] = await pending();
  await request('/shell/approvals', 'POST', { id: fourth.id, choice: 'deny' });
  assert.equal((await different).state, 'denied');

  const child = ctx.harnessSessions.create({ parentId: session.id });
  const childTool = expectPresent(
    ctx.harnessTools
      .list({ resourceId: child.id, scope: ctx.harnessSessions.runScope(child.id) })
      .find(({ name }) => name === 'shell'),
    'child shell',
  );
  const childRun = runTool(childTool, 'child-risk', { command }, { signal: AbortSignal.timeout(5000) });
  const [childApproval] = await pending();
  assert.equal(childApproval.sessionId, child.id);
  await request('/shell/approvals', 'POST', { id: childApproval.id, choice: 'deny' });
  assert.equal((await childRun).state, 'denied');

  mkdirSync(target);
  const cancelled = assert.rejects(
    runTool(childTool, 'deleted-child-risk', { command }, { signal: AbortSignal.timeout(5000) }),
  );
  await pending();
  await ctx.harnessSessions.delete([child.id]);
  await cancelled;
  assert.deepEqual((await request('/shell/approvals')).body, []);
  assert.ok(existsSync(target));

  assert.equal((await request('/sessions/' + session.id + '/shell/approved-commands', 'DELETE')).status, 200);
  const revoked = run();
  const [fifth] = await pending();
  await request('/shell/approvals', 'POST', { id: fifth.id, choice: 'deny' });
  assert.equal((await revoked).state, 'denied');
  assert.ok(existsSync(target));

  await request('/sessions/' + session.id + '/permissions', 'PATCH', { permission: 'fullAccess' });
  assert.equal((await run()).state, 'finished');
  assert.ok(!existsSync(target));
  assert.deepEqual((await request('/shell/approvals')).body, []);

  mkdirSync(target);
  await request('/sessions/' + session.id + '/permissions', 'PATCH', { permission: 'standard' });
  const automatic = run();
  await pending();
  await request('/sessions/' + session.id + '/permissions', 'PATCH', { permission: 'fullAccess' });
  assert.equal((await automatic).state, 'finished');
  assert.ok(!existsSync(target));
  mkdirSync(target);
  await request('/sessions/' + session.id + '/permissions', 'PATCH', { permission: 'standard' });
  await app.runtime.configuration.update({ entries: { shell: { config: { approvalTimeoutMs: 50 } } } });
  const configured = expectPresent(
    ctx.harnessTools
      .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
      .find(({ name }) => name === 'shell'),
    'configured shell',
  );
  const expired = await runTool(configured, 'expired-risk', { command });
  assert.equal(expired.state, 'denied');
  assert.match(JSON.stringify(expired.content), /approval expired/i);
  assert.ok(existsSync(target));
  assert.deepEqual((await request('/shell/approvals')).body, []);
});
