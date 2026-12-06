import { runTool } from '@mini-harness/tools/execution';
import { seedInboxPause, sendRun, toolRecords } from '../support/runs.ts';
import { expectPresent } from '../support/required.ts';
import { writePlugin } from '../support/plugin-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { existsSync, mkdirSync, truncateSync, writeFileSync } from 'node:fs';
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
  await app.runtime.configuration.update({ entries: { terminal: { disabled: false } } });
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  await request('/sessions/' + session.id + '/runs', 'POST', { message: 'Run twice' });
  assert.equal((await finish(session.id)).body.run.state, 'completed');
  assert.deepEqual((await request('/shell/approvals')).body, []);
  const history = (await request('/sessions/' + session.id + '/history')).body.timeline;
  const results = toolRecords(history);
  assert.equal(results.length, 2);
  assert.ok(results.every(({ content }) => content.details?.exitCode === 0 && content.state === 'finished'));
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
  await app.runtime.configuration.update({ entries: { terminal: { disabled: true } } });
  assert.doesNotMatch(await advertised(sibling.id), /"name":"shell"/);
  assert.equal((await request('/shell/approvals')).status, 404);
});

test('Shell preserves native workspace and environment', async (t) => {
  const { app, paths, request } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  await app.runtime.configuration.update({ entries: { terminal: { disabled: false } } });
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
  const dialects: { id: string; title: string; available: boolean; executable?: string }[] = (
    await request('/shell/dialects')
  ).body;
  const available = dialects.filter((shell) => shell.available).map(({ id }) => id);
  for (const id of available) {
    const command =
      id === 'cmd'
        ? 'node -e "process.stdout.write(process.argv[1])" "中文 word"'
        : id === 'pwsh' || id === 'powershell'
          ? "Write-Output ('中文' + ' word')"
          : "printf '%s %s' 中文 'word'";
    const output = await runTool(tool, 'dialect-' + id, { shell: id, command });
    assert.equal(output.state, 'finished', JSON.stringify(output.content));
    assert.match(String(output.details?.stdout), /中文 word/, 'Interpreter ' + id);
  }
  const unavailable = ['cmd', 'powershell', 'pwsh', 'bash', 'sh'].find((id) => !available.includes(id));
  if (unavailable)
    assert.throws(
      () => runTool(tool, 'unavailable-dialect', { shell: unavailable, command: 'echo unreachable' }),
      /Invalid arguments/,
    );
});

test('configured interpreter paths replace discovery and a missing path fails explicitly', async (t) => {
  const { app, request } = await fixture(t);
  await app.runtime.configuration.update({ entries: { terminal: { disabled: false } } });
  const ctx = app.runtime.plugins.ctx;
  const list = async () =>
    (await request('/shell/dialects')).body as {
      id: string;
      title: string;
      available: boolean;
      executable?: string;
    }[];
  const detected = (await list()).find((shell) => shell.available);
  assert.ok(detected?.executable);
  assert.ok((await list()).filter((shell) => shell.available).length > 1, 'Needs two interpreters');
  const { id } = ctx.harnessSessions.create();
  const shellTool = () =>
    expectPresent(
      ctx.harnessTools
        .list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) })
        .find(({ name }) => name === 'shell'),
      'shell',
    );
  await app.runtime.configuration.update({
    entries: { terminal: { config: { executables: { [detected.id]: detected.executable } } } },
  });
  const explicit = await runTool(shellTool(), 'configured-path', {
    shell: detected.id,
    command: 'echo configured',
  });
  assert.equal(explicit.state, 'finished', JSON.stringify(explicit.content));

  const missing = join(process.cwd(), 'missing-interpreter');
  await app.runtime.configuration.update({
    entries: { terminal: { config: { executables: { [detected.id]: missing } } } },
  });
  const after = (await list()).find((shell) => shell.id === detected.id);
  assert.equal(after?.available, false);
  assert.equal(after?.executable, undefined);
  assert.ok(after?.title);
  await assert.rejects(
    async () => runTool(shellTool(), 'missing-path', { shell: detected.id, command: 'echo unreachable' }),
    /Invalid arguments/,
  );
});

test('terminal tools appear only when they have a resource or a way to create one', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  const session = ctx.harnessSessions.create();
  ctx.harnessConversationPermissions.set(session.id, 'fullAccess');
  const tool = (name: string) =>
    expectPresent(
      ctx.harnessTools
        .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
        .find((candidate) => candidate.name === name),
      name,
    );
  const names = () =>
    ctx.harnessTools
      .list({ resourceId: session.id, scope: ctx.harnessSessions.runScope(session.id) })
      .map(({ name }) => name)
      .filter((name) => name.startsWith('terminal_'))
      .sort();
  assert.deepEqual(names(), ['terminal_list', 'terminal_open']);
  const opened = await runTool(tool('terminal_open'), 'open', {});
  assert.equal(opened.state, 'finished');
  const message = opened.content[0];
  if (message?.type !== 'text') assert.fail('Missing terminal result');
  assert.deepEqual(names(), [
    'terminal_close',
    'terminal_list',
    'terminal_open',
    'terminal_read',
    'terminal_send',
  ]);
  assert.equal(
    (await runTool(tool('terminal_close'), 'close', { id: JSON.parse(message.text).id })).state,
    'finished',
  );
  assert.deepEqual(names(), ['terminal_list', 'terminal_open']);
});

test('independent shell calls use one task, retain output channels and do not duplicate process output', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.plugins.ctx;
  await app.runtime.configuration.update({
    entries: { terminal: { disabled: false, config: { timeoutMs: 1000 } } },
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
  await app.runtime.configuration.update({ entries: { terminal: { disabled: false } } });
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
    const results = toolRecords(completed.timeline);
    assert.equal(results.length, 1);
    assert.equal(results[0].id, active.records[0].id);
    assert.deepEqual(results[0].content.details, { exitCode: 0, timeoutMs: 15000 });
    assert.match(JSON.stringify(results[0].content.content), /final-shell-output/);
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
  assert.equal(first.message, command);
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
  assert.equal(backgroundApproval.message, command);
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
  await app.runtime.configuration.update({ entries: { terminal: { config: { approvalTimeoutMs: 50 } } } });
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

test(
  'native terminals preserve workspace, REPL state and output revisions across Runs',
  { timeout: 30000 },
  async (t) => {
    const { app, paths, request, finish } = await fixture(t, ({ messages }) => {
      const last = messages.at(-1);
      if (last?.role === 'user' && last.content === 'Open a terminal')
        return { tool: 'terminal_open', args: {} };
      if (last?.role === 'user' && last.content === 'List terminals')
        return { tool: 'terminal_list', args: {} };
      return 'Done';
    });
    const ctx = app.runtime.plugins.ctx;
    const { id } = ctx.harnessSessions.create();
    ctx.harnessConversationPermissions.set(id, 'fullAccess');
    const { id: sibling } = ctx.harnessSessions.create();
    ctx.harnessConversationPermissions.set(sibling, 'fullAccess');
    const run = async (message: string) => {
      const receipt = await request('/sessions/' + id + '/runs', 'POST', { message });
      assert.ok(receipt.status < 300);
      assert.equal((await finish(id)).body.run.state, 'completed');
      const history = (await request('/sessions/' + id + '/history')).body.timeline;
      const last = expectPresent(toolRecords(history).at(-1), 'last tool result');
      const result = last.content.content?.[0];
      if (result?.type !== 'text') assert.fail('Missing terminal result');
      return JSON.parse(result.text);
    };
    const terminal = await run('Open a terminal');
    assert.equal(terminal.status, 'running');
    assert.equal(await realpath(terminal.cwd), await realpath(paths.cwd));
    assert.deepEqual(await run('List terminals'), [
      { id: terminal.id, shell: terminal.shell, cwd: terminal.cwd, status: 'running' },
    ]);

    const tool = (name: string, sessionId = id) =>
      expectPresent(
        ctx.harnessTools
          .list({ resourceId: sessionId, scope: ctx.harnessSessions.runScope(sessionId) })
          .find((tool) => tool.name === name),
        name,
      );
    const call = async (name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
      const result = await runTool(tool(name), name, { id: terminal.id, ...args }, { signal });
      assert.equal(result.state, 'finished', JSON.stringify(result.content));
      const message = expectPresent(result.content[0], 'terminal result');
      assert.equal(message.type, 'text');
      return JSON.parse(message.text);
    };
    const siblingTools = ctx.harnessTools.list({
      resourceId: sibling,
      scope: ctx.harnessSessions.runScope(sibling),
    });
    assert.ok(
      !siblingTools.some(({ name }) => name === 'terminal_read'),
      'terminal_read requires a terminal in this conversation',
    );
    const opened = await runTool(tool('terminal_open', sibling), 'open-sibling', {});
    assert.equal(opened.state, 'finished');
    const openedMessage = opened.content[0];
    if (openedMessage?.type !== 'text') assert.fail('Missing sibling terminal result');
    const foreignTerminal = JSON.parse(openedMessage.text);
    await assert.rejects(
      runTool(tool('terminal_read', sibling), 'foreign', { id: terminal.id }),
      /not found/,
    );
    await runTool(tool('terminal_close', sibling), 'close-sibling', { id: foreignTerminal.id });

    const scoped = `session:${id}` as const;
    const providers = new URL('../support/scoped-providers.js', import.meta.url).href;
    writePlugin(
      paths.plugins,
      'pipes-only',
      {},
      `
      import { processProvider } from ${JSON.stringify(providers)};
      export const provide = ['harnessProcess'];
      export function apply(ctx) { ctx.provide('harnessProcess', processProvider('ordinary process')); }
    `,
    );
    await app.runtime.configuration.update({
      scopes: {
        [scoped]: {
          isolate: ['harnessProcess'],
          entries: { 'pipes-only': { name: '../../plugins/pipes-only' } },
        },
      },
    });
    await ctx.harnessProfileScopes.prepare(scoped);
    const tools = ctx.harnessTools.list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) });
    assert.ok(!tools.some(({ name }) => name === 'terminal_open'));
    assert.ok(tools.some(({ name }) => name === 'terminal_close'));
    assert.deepEqual(await run('List terminals'), [
      { id: terminal.id, shell: terminal.shell, cwd: terminal.cwd, status: 'running' },
    ]);

    let revision = 0;
    let seen = '';
    const read = async (accept: (output: string) => boolean) => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const update = await call('terminal_read', { revision, timeoutMs: 500 });
        assert.ok(update.revision >= revision);
        revision = update.revision;
        seen = update.output;
        if (accept(seen)) return update;
      }
      assert.fail('Expected terminal output in: ' + seen.slice(-1000));
    };
    const windows = process.platform === 'win32';
    writeFileSync(join(paths.cwd, 'terminal-cwd-test'), '');
    const shellPrompt = (output: string) =>
      windows
        ? output.toLowerCase().includes((terminal.cwd + '>').toLowerCase())
        : /(?:^|\n)[$#]/m.test(output);
    await read(shellPrompt);
    await call('terminal_send', { input: 'node -i\r', timeoutMs: 0 });
    await read((output) => output.includes('Welcome to Node.js') && /^> *$/m.test(output));
    await call('terminal_send', {
      input:
        "var held = ['中文', require('node:fs').existsSync('terminal-cwd-test'), process.stdin.isTTY]; console.log('STATE-' + 'READY');\r",
      timeoutMs: 0,
    });
    await read((output) => output.includes('STATE-READY') && /^> *$/m.test(output));
    await call('terminal_send', {
      input: "console.log('RESULT-' + 'VALUE', JSON.stringify(held));\r",
      timeoutMs: 0,
    });
    await read((output) => output.includes('RESULT-VALUE ["中文",true,true]'));

    await call('terminal_send', {
      input:
        "for (let i = 0; i < 1000; i++) console.log(i, '😀x中文abcd'.repeat(8)); console.log('FLOOD-' + 'END');\r",
      timeoutMs: 0,
    });
    await read((output) => output.includes('FLOOD-END'));
    // The screen keeps the newest text; earlier flood lines have scrolled away.
    const retained = await call('terminal_read', { revision: 0 });
    assert.equal(retained.truncated, true);
    assert.doesNotMatch(retained.output, /�/);

    // Leave the REPL and interrupt a real foreground process in the shell.
    seen = '';
    await call('terminal_send', { input: '.exit\r', timeoutMs: 0 });
    await read(shellPrompt);
    await call('terminal_send', {
      input: "node -e \"console.log('START' + 'ED'); setInterval(()=>{}, 1000)\"\r",
      timeoutMs: 0,
    });
    await read((output) => output.includes('STARTED'));
    const quietDeadline = Date.now() + 3000;
    let observation;
    do {
      observation = await call('terminal_read', { revision, timeoutMs: 50 });
      revision = observation.revision;
    } while (observation.status === 'output' && Date.now() < quietDeadline);
    assert.equal(observation.status, 'timeout');
    const controller = new AbortController();
    const waiting = call('terminal_read', { revision, timeoutMs: 10000 }, controller.signal);
    setImmediate(() => controller.abort());
    await assert.rejects(waiting, { name: 'AbortError' });
    seen = '';
    await call('terminal_send', { input: '\u0003', timeoutMs: 0 });
    await read(shellPrompt);
    await call('terminal_send', { input: 'exit\r', timeoutMs: 0 });
    let final = await call('terminal_read', { revision, timeoutMs: 500 });
    for (let attempt = 0; final.status !== 'exited' && attempt < 20; attempt++) {
      final = await call('terminal_read', { revision: final.revision, timeoutMs: 500 });
    }
    assert.equal(final.status, 'exited');
    await call('terminal_close', {});
  },
);

test(
  'terminal approval only grants one resource and revocation, downgrade and deletion stop it',
  { timeout: 30000 },
  async (t) => {
    const { app, request } = await fixture(t);
    const ctx = app.runtime.plugins.ctx;
    const session = ctx.harnessSessions.create();
    const child = ctx.harnessSessions.create({ parentId: session.id });
    const permissions = ctx.harnessConversationPermissions;
    const tool = (name: string, id = session.id) =>
      expectPresent(
        ctx.harnessTools
          .list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) })
          .find((tool) => tool.name === name),
        name,
      );
    const open = (id?: string) => runTool(tool('terminal_open', id), 'open-terminal', {});
    const pending = async () =>
      (
        await waitUntil(
          () => request('/shell/approvals'),
          ({ body }) => body.length === 1,
        )
      ).body[0];
    const first = open();
    const approval = await pending();
    assert.deepEqual(approval.choices, ['deny', 'once']);
    assert.equal(
      (await request('/shell/approvals', 'POST', { id: approval.id, choice: 'session' })).status,
      400,
    );
    assert.equal(
      (await request('/shell/approvals', 'POST', { id: approval.id, choice: 'once' })).status,
      200,
    );
    assert.equal((await first).state, 'finished');
    const second = open();
    const next = await pending();
    assert.equal((await request('/shell/approvals', 'POST', { id: next.id, choice: 'deny' })).status, 200);
    assert.equal((await second).state, 'denied');
    assert.equal(
      (await request('/sessions/' + session.id + '/shell/approved-commands', 'DELETE')).status,
      200,
    );
    const list = async (id?: string) => {
      const result = (await runTool(tool('terminal_list', id), 'list', {})).content[0];
      if (result?.type !== 'text') assert.fail('Missing terminal list');
      return JSON.parse(result.text);
    };
    assert.deepEqual(await list(), []);

    permissions.set(session.id, 'fullAccess');
    permissions.set(child.id, 'fullAccess');
    assert.equal((await open(child.id)).state, 'finished');
    permissions.set(session.id, 'readOnly');
    assert.equal((await open(child.id)).state, 'denied');
    permissions.set(session.id, 'fullAccess');
    assert.deepEqual(await list(child.id), []);
    assert.equal((await open()).state, 'finished');
    permissions.set(session.id, 'standard');
    assert.deepEqual(await list(), []);
    permissions.set(session.id, 'fullAccess');
    assert.equal((await open()).state, 'finished');
    assert.deepEqual(await ctx.harnessSessions.delete([session.id]), [session.id, child.id]);
    const other = ctx.harnessSessions.create();
    permissions.set(other.id, 'fullAccess');
    assert.equal((await open(other.id)).state, 'finished');
    await app.runtime.configuration.update({ entries: { terminal: { disabled: true } } });
    await app.runtime.configuration.update({ entries: { terminal: { disabled: false } } });
    assert.deepEqual(await list(other.id), []);
    assert.equal((await open(other.id)).state, 'finished');
  },
);

test(
  'a terminal approval that outlives a downgrade does not start a terminal',
  { timeout: 30000 },
  async (t) => {
    const { app, request } = await fixture(t);
    const ctx = app.runtime.plugins.ctx;
    const session = ctx.harnessSessions.create();
    const child = ctx.harnessSessions.create({ parentId: session.id });
    const tool = (name: string, id: string) =>
      expectPresent(
        ctx.harnessTools
          .list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) })
          .find((candidate) => candidate.name === name),
        name,
      );
    const pending = async () =>
      (
        await waitUntil(
          () => request('/shell/approvals'),
          ({ body }) => body.length === 1,
        )
      ).body[0];
    const downgrade = (permission: string) =>
      request('/sessions/' + session.id + '/permissions', 'PATCH', { permission });
    const listed = async (id: string) => {
      const result = await runTool(tool('terminal_list', id), 'list', {});
      const message = result.content[0];
      if (message?.type !== 'text') assert.fail('Missing terminal list');
      return JSON.parse(message.text);
    };
    for (const subject of [session.id, child.id]) {
      const opening = runTool(tool('terminal_open', subject), 'open-terminal', {});
      const approval = await pending();
      assert.equal((await downgrade('readOnly')).status, 200);
      assert.equal(
        (await request('/shell/approvals', 'POST', { id: approval.id, choice: 'once' })).status,
        200,
      );
      assert.equal((await opening).state, 'denied');
      await downgrade('fullAccess');
      assert.deepEqual(await listed(subject), []);
      await downgrade('standard');
    }
  },
);

test(
  'installed Shell dialects keep state and a session log fault closes the terminal and its jobs',
  { timeout: 35000 },
  async (t) => {
    const { app, paths, request } = await fixture(t);
    const ctx = app.runtime.plugins.ctx;
    const sessions = ctx.harnessSessions;
    const { id, workspaceId } = sessions.create();
    ctx.harnessConversationPermissions.set(id, 'fullAccess');
    const call = async (name: string, args: Record<string, unknown>) => {
      const tool = expectPresent(
        ctx.harnessTools.list({ resourceId: id }).find((tool) => tool.name === name),
        name,
      );
      const result = await runTool(tool, name, args);
      const output = result.content[0];
      assert.equal(result.state, 'finished', JSON.stringify(result.content));
      assert.equal(output.type, 'text');
      return JSON.parse(output.text);
    };
    async function observe(terminalId: string, accept: (output: string) => boolean) {
      let revision = 0;
      let seen = '';
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const result = await call('terminal_read', { id: terminalId, revision, timeoutMs: 500 });
        revision = result.revision;
        seen = result.output;
        if (accept(seen)) return seen;
        if (result.status === 'exited') break;
      }
      assert.fail('Expected terminal output in: ' + seen.slice(-1000));
    }

    const available = ((await request('/shell/dialects')).body as { id: string; available: boolean }[])
      .filter((shell) => shell.available)
      .map(({ id }) => id);
    for (const shell of ['bash', 'pwsh', 'powershell'].filter((dialect) => available.includes(dialect))) {
      const terminal = await call('terminal_open', { shell });
      if (shell !== 'bash') await observe(terminal.id, (output) => /PS [^\r\n]*>/.test(output));
      const set =
        shell === 'bash'
          ? "export MH_PTY_TEST='中文'; printf 'STATE-%s\\n' READY"
          : "$env:MH_PTY_TEST = '中文'; [Console]::WriteLine('STATE-' + 'READY')";
      const get =
        shell === 'bash'
          ? 'printf \'SCOPE-%s\\n\' "$MH_PTY_TEST"'
          : "[Console]::WriteLine('SCOPE-' + $env:MH_PTY_TEST)";
      await call('terminal_send', { id: terminal.id, input: set + '\r', timeoutMs: 0 });
      await observe(terminal.id, (output) => output.includes('STATE-READY'));
      await call('terminal_send', { id: terminal.id, input: get + '\r', timeoutMs: 0 });
      await observe(terminal.id, (output) => output.includes('SCOPE-中文'));
      await call('terminal_close', { id: terminal.id });
    }

    const terminal = await call('terminal_open', {});
    const nodeJob = (name: string) =>
      `node -e "console.log('JOB-' + '${name}:' + process.pid); setInterval(()=>{},1000)"`;
    const background = nodeJob('BACK');
    const foreground = nodeJob('FRONT');
    const command =
      process.platform === 'win32'
        ? 'start /b "" ' + background + ' & ' + foreground
        : background + ' & ' + foreground;
    await call('terminal_send', { id: terminal.id, input: command + '\r', timeoutMs: 0 });
    const marks = /JOB-BACK:(\d+)/;
    const front = /JOB-FRONT:(\d+)/;
    const running = await observe(terminal.id, (output) => marks.test(output) && front.test(output));
    const pids = [Number(marks.exec(running)?.[1]), Number(front.exec(running)?.[1])];
    const log = sessions.log(id);
    log.append({ type: 'branch' });
    assert.ok(workspaceId);
    truncateSync(join(paths.home, 'sessions', workspaceId.slice(0, 16), id + '.jsonl'), 0);
    assert.throws(() => log.append({ type: 'branch' }), /Could not write conversation log/);
    await assert.rejects(call('terminal_open', {}), /Conversation log is unavailable/);
    // The shell may hand reaping of jobs over to the system after it exits.
    const stopped = await waitUntil(
      () =>
        pids.every((pid) => {
          try {
            process.kill(pid, 0);
            return false;
          } catch (error) {
            assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
            return true;
          }
        }),
      Boolean,
    );
    assert.equal(stopped, true);
  },
);
