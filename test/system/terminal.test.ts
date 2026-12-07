import { scopeComposition } from '../support/profile.ts';
import type { Context } from 'mini-harness/cordis';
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

type Request = Awaited<ReturnType<typeof fixture>>['request'];

function sessionTools(ctx: Context, id: string) {
  return ctx.harnessTools.list({ resourceId: id, scope: ctx.harnessSessions.runScope(id) });
}

function tool(ctx: Context, id: string, name: string) {
  return expectPresent(
    sessionTools(ctx, id).find((candidate) => candidate.name === name),
    name,
  );
}

function terminalNames(ctx: Context, id: string) {
  return sessionTools(ctx, id)
    .map(({ name }) => name)
    .filter((name) => name.startsWith('terminal_'))
    .sort();
}

async function terminalResult(ctx: Context, id: string, name: string, args: Record<string, unknown> = {}) {
  const result = await runTool(tool(ctx, id, name), name, args);
  assert.equal(result.state, 'finished', JSON.stringify(result.content));
  const message = result.content[0];
  assert.equal(message?.type, 'text');
  return JSON.parse(message.text);
}

interface Observation {
  revision: number;
  output: string;
  status: string;
}

async function readUntil(
  ctx: Context,
  sessionId: string,
  id: string,
  accept: (observation: Observation) => boolean,
  revision = 0,
) {
  const deadline = Date.now() + 10_000;
  let output = '';
  do {
    const result: Observation = await terminalResult(ctx, sessionId, 'terminal_read', {
      id,
      revision,
      timeoutMs: Math.max(0, Math.min(500, deadline - Date.now())),
    });
    assert.ok(result.revision >= revision);
    revision = result.revision;
    output = result.output;
    if (accept(result)) return result;
    if (result.status === 'exited') break;
  } while (Date.now() < deadline);
  assert.fail('Expected terminal output in: ' + output.slice(-1000));
}

async function shellCatalog(request: Request) {
  const { body, status } = await request('/shell/dialects');
  assert.equal(status, 200);
  return body as { id: string; executable?: string }[];
}

async function pendingApproval(request: Request) {
  const { body } = await waitUntil(
    () => request('/approvals'),
    ({ body }) => body.length === 1,
  );
  return body[0];
}

async function decideApproval(request: Request, id: string, choice: 'once' | 'deny' | 'session') {
  assert.equal((await request('/approvals', 'POST', { id, choice })).status, 200);
}

test('read-only ancestry hides Shell even for a child with automatic approval', async (t) => {
  const { app, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { id } = ctx.harnessSessions.create();
  const child = ctx.harnessSessions.create({ ownerId: id });
  ctx.harnessConversationPermissions.set(id, 'readOnly');
  ctx.harnessApprovals.setMode(child.id, 'automatic');
  await sendRun(ctx, child.id, 'Inspect available tools');
  const tools = JSON.stringify(mock.requests.at(-1)?.tools ?? []);
  assert.match(tools, /"name":"read"/);
  assert.doesNotMatch(tools, /"name":"(?:shell|terminal_open|write)"/);
});

test('Shell preserves native workspace and environment', async (t) => {
  const { app, paths, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  const previous = process.env.MINI_HARNESS_TEST_ENV;
  process.env.MINI_HARNESS_TEST_ENV = 'native-environment';
  t.after(() => {
    if (previous === undefined) delete process.env.MINI_HARNESS_TEST_ENV;
    else process.env.MINI_HARNESS_TEST_ENV = previous;
  });
  const { id } = ctx.harnessSessions.create();
  const shell = tool(ctx, id, 'shell');
  const result = await runTool(shell, 'native-environment', {
    command: 'node -e "console.log(JSON.stringify([process.cwd(), process.env.MINI_HARNESS_TEST_ENV]))"',
  });
  assert.equal(result.state, 'finished');
  const [cwd, value] = JSON.parse(String(result.details?.stdout));
  assert.equal(await realpath(cwd), await realpath(paths.cwd));
  assert.equal(value, 'native-environment');
  if (process.platform === 'win32') {
    const name = '中文日本語.txt';
    writeFileSync(join(paths.cwd, name), '');
    const native = await runTool(shell, 'native-unicode', { command: 'chcp && where ' + name });
    assert.equal(native.state, 'finished');
    assert.match(String(native.details?.stdout), /65001/);
    assert.ok(String(native.details?.stdout).includes(name));
  }
  const dialects = await shellCatalog(request);
  const available = dialects.filter(({ executable }) => executable).map(({ id }) => id);
  for (const id of available) {
    const command =
      id === 'cmd'
        ? 'node -e "process.stdout.write(process.argv[1])" "中文 word"'
        : id === 'pwsh' || id === 'powershell'
          ? "Write-Output ('中文' + ' word')"
          : "printf '%s %s' 中文 'word'";
    const output = await runTool(shell, 'dialect-' + id, { shell: id, command });
    assert.equal(output.state, 'finished', JSON.stringify(output.content));
    assert.match(String(output.details?.stdout), /中文 word/, 'Interpreter ' + id);
  }
  const unavailable = dialects.find(({ executable }) => !executable);
  if (unavailable)
    assert.throws(
      () => runTool(shell, 'unavailable-dialect', { shell: unavailable.id, command: 'echo unreachable' }),
      /Invalid arguments/,
    );

  const native = process.platform === 'win32' ? 'cmd' : 'sh';
  const configured = await request('/settings/plugins/terminal', 'PATCH', {
    executables: { [native]: process.execPath },
  });
  assert.equal(configured.status, 200);
  assert.equal((await shellCatalog(request)).find(({ id }) => id === native)?.executable, process.execPath);
});

test('independent shell calls use one task, retain output channels and do not duplicate process output', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  await app.runtime.configuration.update({
    plugins: [{ id: 'terminal', disabled: false, config: { timeoutMs: 1000 } }],
  });
  const session = ctx.harnessSessions.create();
  ctx.harnessApprovals.setMode(session.id, 'automatic');
  seedInboxPause(ctx.harnessSessions.log(session.id));
  const command = 'node -e "setTimeout(() => console.log(\'task-output\'), 1500)"';
  const receipt = await runTool(tool(ctx, session.id, 'start_background'), 'background-shell', {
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
  const { harnessConversationExecution: runs, harnessSessions: sessions } = app.runtime.ctx;
  const { id } = sessions.create();
  const events: StreamEvent[] = [];
  const work = sendRun(app.runtime.ctx, id, 'Stream shell output', (event) => events.push(event));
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
  const ctx = app.runtime.ctx;
  const session = ctx.harnessSessions.create();
  const shell = tool(ctx, session.id, 'shell');
  const target = join(paths.cwd, 'approval-target');
  mkdirSync(target);
  const command = process.platform === 'win32' ? 'rmdir /s /q approval-target' : 'rm -rf approval-target';
  const run = (value = command) =>
    runTool(shell, 'risk', { command: value }, { signal: AbortSignal.timeout(5000) });

  const denied = run();
  const first = await pendingApproval(request);
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, true);
  assert.equal(first.message, command);
  assert.equal((await request('/approvals', 'POST', { id: first.id, choice: 'automatic' })).status, 400);
  await decideApproval(request, first.id, 'deny');
  assert.equal((await denied).state, 'denied');
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, false);
  assert.ok(existsSync(target));

  const background = tool(ctx, session.id, 'start_background');
  seedInboxPause(ctx.harnessSessions.log(session.id));
  const receipt = await runTool(background, 'background-approval', { tool: 'shell', arguments: { command } });
  const base = '/sessions/' + session.id + '/background';
  const workId = String(receipt.details?.workId);
  const backgroundApproval = await pendingApproval(request);
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, true);
  await decideApproval(request, backgroundApproval.id, 'deny');
  const [retried] = await waitUntil(
    async () => (await request(base)).body,
    (items) => items[0]?.id === workId && items[0]?.state === 'completed',
  );
  assert.equal(retried.result.toolState, 'denied');
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, false);
  assert.ok(existsSync(target));

  const allowed = run();
  const second = await pendingApproval(request);
  await decideApproval(request, second.id, 'once');
  assert.equal((await allowed).state, 'finished');
  assert.ok(!existsSync(target));

  mkdirSync(target);
  const remembered = run();
  const third = await pendingApproval(request);
  await decideApproval(request, third.id, 'session');
  assert.equal((await remembered).state, 'finished');
  assert.ok(!existsSync(target));

  mkdirSync(target);
  assert.equal((await run()).state, 'finished');
  assert.ok(!existsSync(target));

  const different = run(command + ' ');
  const fourth = await pendingApproval(request);
  await decideApproval(request, fourth.id, 'deny');
  assert.equal((await different).state, 'denied');

  const child = ctx.harnessSessions.create({ ownerId: session.id });
  mkdirSync(target);
  const cancelled = assert.rejects(
    runTool(
      tool(ctx, child.id, 'shell'),
      'deleted-child-risk',
      { command },
      { signal: AbortSignal.timeout(5000) },
    ),
  );
  assert.equal((await pendingApproval(request)).sessionId, child.id);
  await ctx.harnessSessions.delete([child.id]);
  await cancelled;
  assert.deepEqual((await request('/approvals')).body, []);
  assert.ok(existsSync(target));

  assert.equal((await request('/sessions/' + session.id + '/approvals', 'DELETE')).status, 200);
  const revoked = run();
  const fifth = await pendingApproval(request);
  await decideApproval(request, fifth.id, 'deny');
  assert.equal((await revoked).state, 'denied');
  assert.ok(existsSync(target));

  const automatic = run();
  await pendingApproval(request);
  await request('/sessions/' + session.id + '/approval-mode', 'PATCH', { mode: 'automatic' });
  assert.equal((await automatic).state, 'finished');
  assert.ok(!existsSync(target));
  mkdirSync(target);
  await request('/sessions/' + session.id + '/approval-mode', 'PATCH', { mode: 'standard' });
  await app.runtime.configuration.update({
    plugins: [{ id: 'approval', config: { timeoutMs: 50 } }],
  });
  const expired = await runTool(tool(ctx, session.id, 'shell'), 'expired-risk', { command });
  assert.equal(expired.state, 'denied');
  assert.match(JSON.stringify(expired.content), /approval expired/i);
  assert.ok(existsSync(target));
  assert.deepEqual((await request('/approvals')).body, []);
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
    const ctx = app.runtime.ctx;
    const { id } = ctx.harnessSessions.create();
    ctx.harnessApprovals.setMode(id, 'automatic');
    const { id: sibling } = ctx.harnessSessions.create();
    ctx.harnessApprovals.setMode(sibling, 'automatic');
    const run = async (message: string) => {
      const {
        body: { leafId },
      } = await request('/sessions/' + id + '/history');
      const receipt = await request('/sessions/' + id + '/runs', 'POST', {
        message,
        target: { leafId },
      });
      assert.ok(receipt.status < 300);
      assert.equal((await finish(id)).body.run.state, 'completed');
      const history = (await request('/sessions/' + id + '/history')).body.timeline;
      const last = expectPresent(toolRecords(history).at(-1), 'last tool result');
      const result = last.content.content?.[0];
      if (result?.type !== 'text') assert.fail('Missing terminal result');
      return JSON.parse(result.text);
    };
    assert.deepEqual(terminalNames(ctx, id), ['terminal_list', 'terminal_open']);
    const terminal = await run('Open a terminal');
    assert.equal(terminal.status, 'running');
    assert.equal(await realpath(terminal.cwd), await realpath(paths.cwd));
    assert.deepEqual(await run('List terminals'), [
      { id: terminal.id, shell: terminal.shell, cwd: terminal.cwd, status: 'running' },
    ]);

    const call = (name: string, args = {}) => terminalResult(ctx, id, name, { id: terminal.id, ...args });
    const foreign = await terminalResult(ctx, sibling, 'terminal_open');
    await assert.rejects(
      runTool(tool(ctx, sibling, 'terminal_read'), 'foreign', { id: terminal.id }),
      /not found/,
    );
    await terminalResult(ctx, sibling, 'terminal_close', { id: foreign.id });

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
      plugins: [
        scopeComposition({
          [scoped]: {
            isolate: ['harnessProcess'],
            entries: [{ id: 'pipes-only', module: '../../plugins/pipes-only/plugin.js' }],
          },
        }),
      ],
    });
    await ctx.harnessProfileScopes.prepare(scoped);
    assert.ok(!terminalNames(ctx, id).includes('terminal_open'));

    let revision = 0;
    const read = async (accept: (output: string) => boolean) => {
      const observation = await readUntil(ctx, id, terminal.id, ({ output }) => accept(output), revision);
      revision = observation.revision;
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
    const retained = await call('terminal_read', { revision: 0 });
    assert.equal(retained.truncated, true);
    assert.doesNotMatch(retained.output, /�/);

    // Leave the REPL and interrupt a real foreground process in the shell.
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
    const waiting = runTool(
      tool(ctx, id, 'terminal_read'),
      'cancel-read',
      { id: terminal.id, revision, timeoutMs: 10000 },
      { signal: controller.signal },
    );
    setImmediate(() => controller.abort());
    await assert.rejects(waiting, { name: 'AbortError' });
    await call('terminal_send', { input: '\u0003', timeoutMs: 0 });
    await read(shellPrompt);
    await call('terminal_send', { input: 'exit\r', timeoutMs: 0 });
    await readUntil(ctx, id, terminal.id, ({ status }) => status === 'exited', revision);
    await call('terminal_close');
    assert.deepEqual(terminalNames(ctx, id), []);
  },
);

test(
  'terminal grants are scoped to a resource or conversation and respect revocation and teardown',
  { timeout: 30000 },
  async (t) => {
    const { app, request } = await fixture(t);
    const ctx = app.runtime.ctx;
    const session = ctx.harnessSessions.create();
    const child = ctx.harnessSessions.create({ ownerId: session.id });
    const permissions = ctx.harnessConversationPermissions;
    const open = (id = session.id) => runTool(tool(ctx, id, 'terminal_open'), 'open-terminal', {});
    const list = (id = session.id) => terminalResult(ctx, id, 'terminal_list');
    const openWith = async (choice: 'once' | 'deny', id = session.id) => {
      const opening = open(id);
      const approval = await pendingApproval(request);
      assert.equal(approval.sessionId, id);
      assert.deepEqual(approval.choices, ['deny', 'session', 'once']);
      await decideApproval(request, approval.id, choice);
      return opening;
    };
    assert.equal((await openWith('once')).state, 'finished');

    const command = process.platform === 'win32' ? 'rmdir /s /q approval-target' : 'rm -rf approval-target';
    const results = Promise.all([
      open(),
      open(),
      open(child.id),
      runTool(tool(ctx, session.id, 'shell'), 'one-shot', { command }),
    ]);
    const { body: approvals }: { body: { id: string; sessionId: string; message: string }[] } =
      await waitUntil(
        () => request('/approvals'),
        ({ body }) => body.length === 4,
      );
    const parentTerminals = approvals.filter(
      ({ sessionId, message }) => sessionId === session.id && message !== command,
    );
    assert.equal(parentTerminals.length, 2);
    await decideApproval(request, parentTerminals[0].id, 'session');
    const stillPending = approvals.filter((approval) => !parentTerminals.includes(approval));
    assert.deepEqual((await request('/approvals')).body, stillPending);
    for (const { id } of stillPending) await decideApproval(request, id, 'deny');
    assert.deepEqual(
      (await results).map(({ state }) => state),
      ['finished', 'finished', 'denied', 'denied'],
    );
    for (const { id } of await list()) await terminalResult(ctx, session.id, 'terminal_close', { id });
    assert.deepEqual(await list(), []);
    assert.equal((await open()).state, 'finished');
    const fork = await ctx.harnessSessions.fork({ sessionId: session.id, entryId: null });
    assert.deepEqual(await list(fork.id), []);
    assert.equal((await open(fork.id)).state, 'finished');
    assert.equal((await request('/sessions/' + session.id + '/approvals', 'DELETE')).status, 200);
    assert.deepEqual(await list(), []);
    assert.equal((await openWith('deny')).state, 'denied');
    const revokedFork = await ctx.harnessSessions.fork({ sessionId: session.id, entryId: null });
    assert.equal((await openWith('deny', revokedFork.id)).state, 'denied');
    assert.equal((await open(fork.id)).state, 'finished');

    ctx.harnessApprovals.setMode(session.id, 'automatic');
    ctx.harnessApprovals.setMode(child.id, 'automatic');
    assert.equal((await open(child.id)).state, 'finished');
    const stale = tool(ctx, child.id, 'terminal_open');
    permissions.set(session.id, 'readOnly');
    assert.equal((await runTool(stale, 'denied-terminal', {})).state, 'denied');
    permissions.set(session.id, 'normal');
    assert.deepEqual(await list(child.id), []);
    assert.equal((await open()).state, 'finished');
    ctx.harnessApprovals.setMode(session.id, 'standard');
    assert.deepEqual(await list(), []);
    ctx.harnessApprovals.setMode(session.id, 'automatic');
    assert.equal((await open()).state, 'finished');
    assert.deepEqual(await ctx.harnessSessions.delete([session.id]), [session.id, child.id]);
    const other = ctx.harnessSessions.create();
    ctx.harnessApprovals.setMode(other.id, 'automatic');
    assert.equal((await open(other.id)).state, 'finished');
    await app.runtime.configuration.update({ plugins: [{ id: 'terminal', disabled: true }] });
    await app.runtime.configuration.update({ plugins: [{ id: 'terminal', disabled: false }] });
    assert.deepEqual(await list(other.id), []);
    assert.equal((await open(other.id)).state, 'finished');
    assert.deepEqual(await list(fork.id), []);
    assert.equal((await open(fork.id)).state, 'finished');
  },
);

test(
  'a terminal approval that outlives a downgrade does not start a terminal',
  { timeout: 30000 },
  async (t) => {
    const { app, request } = await fixture(t);
    const ctx = app.runtime.ctx;
    const session = ctx.harnessSessions.create();
    const child = ctx.harnessSessions.create({ ownerId: session.id });
    const downgrade = (permission: string) =>
      request('/sessions/' + session.id + '/permissions', 'PATCH', { mode: permission });
    for (const subject of [session.id, child.id]) {
      const opening = runTool(tool(ctx, subject, 'terminal_open'), 'open-terminal', {});
      const approval = await pendingApproval(request);
      assert.equal((await downgrade('readOnly')).status, 200);
      await decideApproval(request, approval.id, 'session');
      assert.equal((await opening).state, 'denied');
      await downgrade('normal');
      assert.deepEqual(await terminalResult(ctx, subject, 'terminal_list'), []);
      const retry = runTool(tool(ctx, subject, 'terminal_open'), 'retry-terminal', {});
      await decideApproval(request, (await pendingApproval(request)).id, 'deny');
      assert.equal((await retry).state, 'denied');
    }
  },
);

test(
  'installed shell dialects render Unicode and a log fault closes the terminal and its jobs',
  { timeout: 35000 },
  async (t) => {
    const { app, paths, request } = await fixture(t);
    const ctx = app.runtime.ctx;
    const sessions = ctx.harnessSessions;
    const { id, workspaceId } = sessions.create();
    ctx.harnessApprovals.setMode(id, 'automatic');
    const call = (name: string, args = {}) => terminalResult(ctx, id, name, args);
    const read = (terminalId: string, accept: (output: string) => boolean) =>
      readUntil(ctx, id, terminalId, ({ output }) => accept(output));

    const scripts: Record<string, string> = {
      bash: `export MH_PTY_TEST='中文'; printf 'SCOPE-%s\\n' "$MH_PTY_TEST"`,
      pwsh: "$env:MH_PTY_TEST = '中文'; [Console]::WriteLine('SCOPE-' + $env:MH_PTY_TEST)",
    };
    scripts.powershell = scripts.pwsh;
    for (const { id: shell, executable } of await shellCatalog(request)) {
      const script = scripts[shell];
      if (!executable || !script) continue;
      const { id } = await call('terminal_open', { shell });
      if (shell !== 'bash') await read(id, (output) => /PS [^\r\n]*>/.test(output));
      await call('terminal_send', { id, input: script + '\r', timeoutMs: 0 });
      await read(id, (output) => output.includes('SCOPE-中文'));
      await call('terminal_close', { id });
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
    const { output: running } = await read(terminal.id, (output) => marks.test(output) && front.test(output));
    const pids = [Number(marks.exec(running)?.[1]), Number(front.exec(running)?.[1])];
    const opening = tool(ctx, id, 'terminal_open');
    const log = sessions.log(id);
    log.append({ type: 'plugin-record', namespace: 'fixture', data: null });
    assert.ok(workspaceId);
    truncateSync(join(paths.home, 'sessions', workspaceId.slice(0, 16), id + '.jsonl'), 0);
    assert.throws(
      () => log.append({ type: 'plugin-record', namespace: 'fixture', data: null }),
      /Could not write conversation log/,
    );
    await assert.rejects(runTool(opening, 'faulted', {}), /Conversation log is unavailable/);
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

test(
  'pending approvals hold preaccepted input and new plugin notifications until all settle',
  { timeout: 15000 },
  async (t) => {
    const { promise: releaseModel, resolve: release } = Promise.withResolvers<void>();
    const { promise: entered, resolve: requestStarted } = Promise.withResolvers<void>();
    t.after(() => release());
    const controller = new AbortController();
    t.after(() => controller.abort());
    const { app, request, paths, mock } = await fixture(t, async ({ messages }) => {
      if (messages.at(-1)?.content === 'Hold this Run') {
        requestStarted();
        await releaseModel;
        return { tool: 'read', args: { path: 'steering.txt' } };
      }
      return 'Continued';
    });
    writeFileSync(join(paths.cwd, 'steering.txt'), 'The read tool ran.');
    const ctx = app.runtime.ctx;
    const { id } = ctx.harnessSessions.create();
    const execution = ctx.harnessConversationExecution;
    execution.send(id, { message: 'Hold this Run', origin: { source: 'user' } });
    const run = expectPresent(execution.currentRun(id), 'held Run');
    await entered;
    const queued = execution.send(id, {
      message: 'Preaccepted inbox reply',
      mode: 'steer',
      origin: { source: 'user' },
    });
    const approvals = ['one', 'two'].map((callId) =>
      runTool(tool(ctx, id, 'terminal_open'), callId, {}, { signal: controller.signal }),
    );
    for (const approval of approvals) void approval.catch(() => {});
    const { body: pending } = await waitUntil(
      () => request('/approvals'),
      ({ body }) => body.length === 2,
    );
    for (const mode of ['queue', 'steer', 'interrupt'] as const)
      assert.throws(
        () => execution.send(id, { message: 'Rejected input', mode, origin: { source: 'user' } }),
        /approval is pending/,
      );
    assert.equal(
      (await request('/sessions/' + id + '/questions', 'POST', { runId: run.id, callId: 'unknown' })).status,
      409,
    );
    const taskNotice = execution.send(id, {
      message: 'Background task finished',
      origin: { source: 'task', taskId: 'background-task' },
      mode: 'queue',
    });
    const agentNotice = execution.send(id, {
      message: 'Child agent finished',
      origin: { source: 'agent', senderSessionId: 'child' },
      mode: 'steer',
    });
    const pluginNotice = execution.send(id, { message: 'Plugin finished' });
    const pendingIds = [queued, taskNotice, agentNotice, pluginNotice];
    assert.deepEqual(
      execution.queue(id).map(({ id }) => id),
      pendingIds,
    );

    release();
    const records = await waitUntil(
      () => toolRecords(execution.history(id).timeline),
      (records) => records.some(({ content }) => content.name === 'read'),
    );
    assert.equal(records.find(({ content }) => content.name === 'read')?.content.state, 'finished');
    await decideApproval(request, pending[0].id, 'deny');
    assert.deepEqual(
      execution.queue(id).map(({ id }) => id),
      pendingIds,
    );
    assert.equal(mock.requests.length, 1);
    await decideApproval(request, pending[1].id, 'deny');
    await Promise.all(approvals);
    await run.result;
    await waitUntil(
      () => execution.queue(id),
      (queue) => queue.length === 0,
    );
    await execution.currentRun(id)?.result;
    const messages = JSON.stringify(mock.requests.at(-1)?.messages);
    for (const text of [
      'Preaccepted inbox reply',
      'Background task finished',
      'Child agent finished',
      'Plugin finished',
    ])
      assert.ok(messages.includes(text), text);
  },
);

test('an internal interrupt takes effect once approval clears', { timeout: 15000 }, async (t) => {
  const { app, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.content === 'Open a terminal' ? { tool: 'terminal_open', args: {} } : 'Continued',
  );
  const { harnessSessions: sessions, harnessConversationExecution: execution } = app.runtime.ctx;
  const { id } = sessions.create();
  execution.send(id, { message: 'Open a terminal', origin: { source: 'user' } });
  const run = expectPresent(execution.currentRun(id), 'approval Run');
  const approval = await pendingApproval(request);
  const messageId = execution.send(id, { message: 'Interrupt after approval', mode: 'interrupt' });
  assert.equal(run.signal.aborted, false);
  assert.equal(execution.queue(id)[0]?.id, messageId);
  await decideApproval(request, approval.id, 'deny');
  await assert.rejects(run.result, /Interrupted by a new message/);
  await waitUntil(
    () => execution.info(id),
    (next) => next?.id !== run.id && next?.state === 'completed',
  );
  assert.deepEqual(execution.queue(id), []);
});

test('approval requests and access restrictions remain independent without Terminal', async (t) => {
  const { app, request } = await fixture(t);
  await app.runtime.configuration.update({ plugins: [{ id: 'terminal', disabled: true }] });
  const ctx = app.runtime.ctx;
  const { id } = ctx.harnessSessions.create();
  let executions = 0;
  const remove = ctx.harnessTools.register({
    name: 'approval_fixture',
    access: 'normal',
    description: 'An independently provided operation',
    parameters: { type: 'object' },
    async execute(_args, context) {
      return ctx.harnessApprovals.request(
        id,
        {
          key: 'fixture/operation',
          source: 'Fixture',
          title: 'Approve fixture',
          message: 'Perform the fixture operation',
        },
        context,
        () => {
          executions++;
          return { state: 'finished' as const, content: [] };
        },
      );
    },
  });
  t.after(remove);
  const operation = tool(ctx, id, 'approval_fixture');
  const pending = runTool(operation, 'fixture', {});
  const approval = await pendingApproval(request);
  assert.equal(approval.message, 'Perform the fixture operation');
  await decideApproval(request, approval.id, 'once');
  assert.equal((await pending).state, 'finished');
  ctx.harnessApprovals.setMode(id, 'automatic');
  ctx.harnessConversationPermissions.set(id, 'readOnly');
  assert.equal((await runTool(operation, 'denied', {})).state, 'denied');
  assert.equal(executions, 1);
  assert.deepEqual((await request('/approvals')).body, []);
});
