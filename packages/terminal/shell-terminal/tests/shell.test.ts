import { inboxRecord } from '@mini-harness/conversation-inbox';
import { waitFor } from '@mini-harness/abort-wait';
import {
  scopeComposition,
  sendRun,
  toolJson,
  toolRecords,
  sessionTool,
  sessionTools,
  expectPresent,
  writePlugin,
  fixture,
  waitUntil,
  editConfiguration,
} from '@mini-harness/test-support';
import type { Context } from '@mini-harness/cordis';
import { runTool } from '@mini-harness/tool-invocation';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { StreamEvent } from '@mini-harness/conversation-stream';
import { realpath } from 'node:fs/promises';

async function pendingApproval(request: Request) {
  return (
    await waitUntil(
      () => request('/approvals'),
      ({ body }) => body.length === 1,
    )
  ).body[0];
}
function decideApproval(request: Request, id: string, choice: 'once' | 'deny' | 'session') {
  return request.expect(200, '/approvals', 'POST', { id, choice });
}

type Request = Awaited<ReturnType<typeof fixture>>['request'];

function terminalNames(ctx: Context, id: string) {
  return sessionTools(ctx, id)
    .map(({ name }) => name)
    .filter((name) => name.startsWith('terminal_'))
    .sort();
}

function workspaceRoot(ctx: Context) {
  const workspaces = ctx.harnessWorkspaces;
  return workspaces.get(expectPresent(workspaces.defaultId, 'default workspace')).path;
}

async function terminalResult(ctx: Context, id: string, name: string, args: Record<string, unknown> = {}) {
  const result = await runTool(sessionTool(ctx, id, name), name, args);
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

/** Teardown must not wait for a job that a failing case left behind. */
function killJobs(pids: Iterable<number>) {
  const taskkill = join(process.env.SystemRoot ?? '', 'System32', 'taskkill.exe');
  for (const pid of pids) {
    try {
      if (process.platform === 'win32')
        spawnSync(taskkill, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else process.kill(pid, 'SIGKILL');
    } catch {
      // The job already exited.
    }
  }
}

test('Shell preserves workspace, environment and native interpreter output', async (t) => {
  const { app, paths, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  const previous = process.env.MINI_HARNESS_TEST_ENV;
  process.env.MINI_HARNESS_TEST_ENV = 'native-environment';
  t.after(() => {
    if (previous === undefined) delete process.env.MINI_HARNESS_TEST_ENV;
    else process.env.MINI_HARNESS_TEST_ENV = previous;
  });
  const { id } = await ctx.harnessSessions.create();
  const { id: unbound } = await ctx.harnessSessions.create({ workspaceId: null });
  const root = workspaceRoot(ctx);
  for (const [sessionId, expected] of [
    [id, root],
    [unbound, paths.cwd],
  ] as const) {
    const result = await runTool(sessionTool(ctx, sessionId, 'shell'), 'native-environment', {
      command: 'node -e "console.log(JSON.stringify([process.cwd(), process.env.MINI_HARNESS_TEST_ENV]))"',
    });
    assert.equal(result.state, 'finished');
    const [cwd, value] = JSON.parse(toolJson(result).stdout);
    assert.equal(await realpath(cwd), await realpath(expected));
    assert.equal(value, 'native-environment');
  }
  const shell = sessionTool(ctx, id, 'shell');
  if (process.platform === 'win32') {
    const name = '中文日本語.txt';
    writeFileSync(join(root, name), '');
    const native = await runTool(shell, 'native-unicode', { command: 'chcp && where ' + name });
    assert.equal(native.state, 'finished');
    assert.match(toolJson(native).stdout, /65001/);
    assert.ok(toolJson(native).stdout.includes(name));
  }
  const dialects = await shellCatalog(request);
  const available = dialects.filter(({ executable }) => executable).map(({ id }) => id);
  if (process.platform === 'darwin') assert.ok(available.includes('zsh'));
  for (const id of available) {
    let command = "printf '%s %s' 中文 'word'";
    if (id === 'cmd') command = 'node -e "process.stdout.write(process.argv[1])" "中文 word"';
    else if (id === 'pwsh' || id === 'powershell') command = "Write-Output ('中文' + ' word')";
    const output = await runTool(shell, 'dialect-' + id, { shell: id, command });
    assert.equal(output.state, 'finished', JSON.stringify(output.content));
    assert.match(toolJson(output).stdout, /中文 word/, 'Interpreter ' + id);
  }
  const document = [
    '<html>',
    '  <head><title>Report</title></head>',
    '  <body><p>5 &lt; 6 &amp; 7</p><script>if (1 < 2) {}</script></body>',
    '</html>',
  ].join('\n');
  writeFileSync(join(workspaceRoot(ctx), 'page.html'), document);
  const powerShell = dialects.find(
    ({ id: name, executable }) => (name === 'pwsh' || name === 'powershell') && executable,
  );
  const output = powerShell
    ? await runTool(shell, 'html-document', {
        shell: powerShell.id,
        command:
          '1..3 | ForEach-Object { Write-Progress -Activity Working -PercentComplete ($_ * 30) }; Get-Content -Raw page.html',
      })
    : await runTool(shell, 'html-document', { command: 'cat page.html' });
  assert.equal(output.state, 'finished', JSON.stringify(output.content));
  assert.doesNotMatch(JSON.stringify(output.content), /CLIXML|<Objs /);
  assert.equal(toolJson(output).stdout.trimEnd(), document);
  const unavailable = dialects.find(({ executable }) => !executable);
  if (unavailable)
    await assert.rejects(
      runTool(shell, 'unavailable-dialect', { shell: unavailable.id, command: 'echo unreachable' }),
      /Invalid arguments/,
    );

  const native = process.platform === 'win32' ? 'cmd' : 'sh';
  const configured = await editConfiguration(request, 'terminal', {
    executables: { [native]: process.execPath },
  });
  assert.equal(configured.status, 200);
  assert.equal((await shellCatalog(request)).find(({ id }) => id === native)?.executable, process.execPath);
});

test('independent shell calls use one task, retain output channels and do not duplicate process output', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  await app.runtime.configuration.update([{ id: 'terminal', disabled: false, config: { timeoutMs: 1000 } }]);
  const session = await ctx.harnessSessions.create();
  ctx.harnessApprovals.setMode(session.id, 'automatic');
  ctx.harnessSessions.log(session.id).append(inboxRecord({ type: 'pause' }));
  const command = 'node -e "setTimeout(() => console.log(\'task-output\'), 1500)"';
  const receipt = await runTool(sessionTool(ctx, session.id, 'start_background'), 'background-shell', {
    tool: 'shell',
    arguments: { command, timeoutMs: 30000 },
  });
  const id = String(receipt.details?.workId);
  const base = '/sessions/' + session.id + '/background';
  const control = sessionTool(ctx, session.id, 'background_control');
  await runTool(control, 'wait', { action: 'wait', workId: id }, { signal: AbortSignal.timeout(35000) });
  const [{ id: workId, state, result }, ...extra] = (await request(base)).body;
  assert.deepEqual([workId, state, ...extra], [id, 'completed']);
  assert.partialDeepStrictEqual(result.details, { exitCode: 0, timeoutMs: 30000 });
  let stdout = '';
  for (const chunk of (await request(base + '/' + id + '/output')).body.chunks)
    if (chunk.channel === 'stdout') stdout += chunk.text;
  assert.match(stdout, /^task-output\r?\n$/);
  assert.doesNotMatch(JSON.stringify(result), /task-output/);
  await ctx.harnessSessions.delete([session.id]);
  await request.expect(404, base);
});

test(
  'foreground Shell streams output and releases managed work on Stop and Interrupt',
  { timeout: 35000 },
  async (t) => {
    const command =
      "node -e \"console.log('live-shell-output');const timer=setInterval(()=>{if(require('node:fs').existsSync('release-shell-test')){clearInterval(timer);console.error('final-shell-output')}},20)\"";
    const heldCommand = 'node -e "console.log(\'held-shell-ready\');setInterval(()=>{},1000)"';
    const { app, request } = await fixture(t, ({ messages }) => {
      const last = messages.at(-1);
      if (last?.role === 'tool') return 'Done';
      if (last?.content === 'Reply after Interrupt') return 'Resumed';
      if (last?.content === 'Hold shell')
        return { tool: 'shell', args: { command: heldCommand, timeoutMs: 60000 } };
      return { tool: 'shell', args: { command, timeoutMs: 15000 } };
    });
    const { harnessConversation: runs, harnessSessions: sessions } = app.runtime.ctx;
    const { id } = await sessions.create();
    const root = workspaceRoot(app.runtime.ctx);
    const events: StreamEvent[] = [];
    const work = sendRun(app.runtime.ctx, id, 'Stream shell output', (event) => events.push(event));
    const release = () => writeFileSync(join(root, 'release-shell-test'), '');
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
      const [result] = results;
      assert.ok(result);
      assert.equal(result.id, active.records[0].id);
      assert.deepEqual(result.content.details, { exitCode: 0, timeoutMs: 15000 });
      assert.match(JSON.stringify(result.content.content), /final-shell-output/);
    } finally {
      release();
      await work.catch(() => {});
    }

    for (const mode of ['stop', 'interrupt'] as const) {
      const { id: held } = await sessions.create();
      const cancelled = assert.rejects(
        sendRun(app.runtime.ctx, held, 'Hold shell'),
        /Stopped by the user|Interrupted by a new message/,
      );
      await waitUntil(
        () => runs.snapshot(held).records,
        (records) => records.some((record) => record.streams?.stdout?.includes('held-shell-ready')),
      );
      const previous = expectPresent(runs.currentRun(held), 'running shell');
      const deadline = AbortSignal.timeout(10000);
      if (mode === 'stop') assert.equal(runs.stop(held, previous.id), true);
      else
        runs.send(held, { message: 'Reply after Interrupt', origin: { source: 'user' }, mode: 'interrupt' });
      await waitFor(cancelled, deadline);
      if (mode === 'interrupt') {
        const replacement = runs.currentRun(held);
        if (replacement) await replacement.result;
        await waitUntil(
          async () => (await request('/sessions/' + held + '/history')).body,
          (history) => JSON.stringify(history.timeline).includes('Resumed'),
        );
      } else assert.equal(runs.currentRun(held), undefined);
      const history = (await request('/sessions/' + held + '/history')).body;
      const records = toolRecords(history.timeline);
      assert.equal(records.length, 1);
      assert.equal(records[0]?.content.state, 'cancelled');
      assert.match(JSON.stringify(records[0]?.content.content), /held-shell-ready/);
    }
  },
);

test('Shell grants match exact commands and Approval can be withdrawn independently', async (t) => {
  const { app, paths, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  const session = await ctx.harnessSessions.create();
  const target = join(workspaceRoot(ctx), 'approval-target');
  mkdirSync(target);
  const command = process.platform === 'win32' ? 'rmdir /s /q approval-target' : 'rm -rf approval-target';
  const run = (value = command) =>
    runTool(
      sessionTool(ctx, session.id, 'shell'),
      'risk',
      { command: value },
      { signal: AbortSignal.timeout(5000) },
    );

  const denied = run();
  const first = await pendingApproval(request);
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, true);
  assert.equal(first.message, command);
  assert.deepEqual(first.title, { en: 'Dangerous command: recursive removal', zh: '危险命令：递归删除' });
  await request.expect(400, '/approvals', 'POST', { id: first.id, choice: 'automatic' });
  await decideApproval(request, first.id, 'deny');
  assert.equal((await denied).state, 'denied');
  assert.equal((await request('/session-summaries?id=' + session.id)).body[0].waitingForUser, false);
  assert.ok(existsSync(target));

  const background = sessionTool(ctx, session.id, 'start_background');
  ctx.harnessSessions.log(session.id).append(inboxRecord({ type: 'pause' }));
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

  mkdirSync(target);
  const pending = assert.rejects(run(command + ' '), { name: 'AbortError' });
  await pendingApproval(request);
  await app.runtime.configuration.update([{ id: 'approval', disabled: true }]);
  await pending;
  assert.ok(existsSync(target));
  assert.equal((await run(command + ' ')).state, 'finished');
  assert.ok(!existsSync(target));
  const open = () => runTool(sessionTool(ctx, session.id, 'terminal_open'), 'approval-toggle-terminal', {});
  assert.equal((await open()).state, 'finished');
  ctx.harnessConversationPermissions.set(session.id, 'readOnly');
  assert.ok(!sessionTools(ctx, session.id).some(({ name }) => name === 'shell'));
  assert.deepEqual(terminalNames(ctx, session.id), ['terminal_list', 'terminal_read']);
  ctx.harnessConversationPermissions.set(session.id, 'normal');
  assert.equal((await open()).state, 'finished');
  await app.runtime.configuration.update([{ id: 'approval', disabled: false }]);
  assert.deepEqual(await terminalResult(ctx, session.id, 'terminal_list'), []);
  const opening = open();
  await decideApproval(request, (await pendingApproval(request)).id, 'deny');
  assert.equal((await opening).state, 'denied');
  const alwaysAskEntry = writePlugin(
    paths.plugins,
    'always-ask',
    `
export const provide = ['harnessTerminalApprovalPolicy'];
export function apply(ctx) {
  ctx.provide('harnessTerminalApprovalPolicy', (operation) => ({
    key: 'fixture/' + operation.type,
    title: 'Fixture approval policy',
    source: operation.executable,
    message: operation.type === 'shell' ? operation.command : 'Open terminal',
  }));
}
`,
  );
  await app.runtime.configuration.update([
    { id: 'terminal-approval-policy', disabled: true },
    { insert: [alwaysAskEntry] },
  ]);
  const safe = run('echo fixture');
  const replacement = await pendingApproval(request);
  assert.equal(replacement.title, 'Fixture approval policy');
  assert.equal(replacement.message, 'echo fixture');
  await decideApproval(request, replacement.id, 'deny');
  assert.equal((await safe).state, 'denied');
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
    const { id } = await ctx.harnessSessions.create();
    ctx.harnessApprovals.setMode(id, 'automatic');
    const { id: sibling } = await ctx.harnessSessions.create({ workspaceId: null });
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
    const all = ['close', 'list', 'open', 'read', 'send'].map((name) => 'terminal_' + name);
    assert.deepEqual(terminalNames(ctx, id), all);
    const root = workspaceRoot(ctx);
    const terminal = await run('Open a terminal');
    assert.deepEqual(terminalNames(ctx, id), all);
    assert.equal(terminal.status, 'running');
    assert.equal(await realpath(terminal.cwd), await realpath(root));
    await app.runtime.configuration.editConfig('terminal', (current) => ({ ...current, timeoutMs: 90000 }));
    assert.deepEqual(await run('List terminals'), [
      { id: terminal.id, shell: terminal.shell, cwd: terminal.cwd, status: 'running' },
    ]);

    const call = (name: string, args = {}) => terminalResult(ctx, id, name, { id: terminal.id, ...args });
    const foreign = await terminalResult(ctx, sibling, 'terminal_open');
    assert.equal(await realpath(foreign.cwd), await realpath(paths.cwd));
    await assert.rejects(
      runTool(sessionTool(ctx, sibling, 'terminal_read'), 'foreign', { id: terminal.id }),
      /not found/,
    );
    await terminalResult(ctx, sibling, 'terminal_close', { id: foreign.id });
    assert.deepEqual(terminalNames(ctx, sibling), all);

    const scoped = `session:${id}` as const;
    const providers = new URL('./scoped-providers.js', import.meta.url).href;
    const pipesOnlyEntry = writePlugin(
      paths.plugins,
      'pipes-only',
      `
      import { processProvider } from ${JSON.stringify(providers)};
      export const provide = ['harnessProcess'];
      export function apply(ctx) { ctx.provide('harnessProcess', processProvider('ordinary process')); }
    `,
    );
    await app.runtime.configuration.update([
      scopeComposition({
        [scoped]: {
          isolate: { harnessProcess: true },
          config: [pipesOnlyEntry],
        },
      }),
    ]);
    await ctx.harnessProfileScopes.resolve(scoped);
    assert.deepEqual(
      terminalNames(ctx, id),
      all.filter((name) => name !== 'terminal_open'),
    );

    let revision = 0;
    const read = async (accept: (output: string) => boolean) => {
      const observation = await readUntil(ctx, id, terminal.id, ({ output }) => accept(output), revision);
      revision = observation.revision;
    };
    const windows = process.platform === 'win32';
    writeFileSync(join(root, 'terminal-cwd-test'), '');
    const shellPrompt = (output: string) =>
      windows ? output.toLowerCase().includes((terminal.cwd + '>').toLowerCase()) : /[$#] *$/.test(output);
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
      sessionTool(ctx, id, 'terminal_read'),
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
  'terminal grants are scoped to a resource or conversation and respect access changes and teardown',
  { timeout: 30000 },
  async (t) => {
    const { app, request } = await fixture(t);
    const ctx = app.runtime.ctx;
    const session = await ctx.harnessSessions.create();
    const child = await ctx.harnessSessions.create({ ownerId: session.id });
    const permissions = ctx.harnessConversationPermissions;
    const open = (id = session.id) => runTool(sessionTool(ctx, id, 'terminal_open'), 'open-terminal', {});
    const list = (id = session.id) => terminalResult(ctx, id, 'terminal_list');
    const openWith = async (choice: 'once' | 'deny', id = session.id) => {
      const opening = open(id);
      const approval = await pendingApproval(request);
      assert.equal(approval.sessionId, id);

      await decideApproval(request, approval.id, choice);
      return opening;
    };
    const downgrade = (permission: string) =>
      request('/sessions/' + session.id + '/permissions', 'PATCH', { mode: permission });
    for (const subject of [session.id, child.id]) {
      const opening = open(subject);
      const approval = await pendingApproval(request);
      assert.equal((await downgrade('readOnly')).status, 200);
      await decideApproval(request, approval.id, 'session');
      assert.equal((await opening).state, 'denied');
      await downgrade('normal');
      assert.deepEqual(await list(subject), []);
      const retry = runTool(sessionTool(ctx, subject, 'terminal_open'), 'retry-terminal', {});
      await decideApproval(request, (await pendingApproval(request)).id, 'deny');
      assert.equal((await retry).state, 'denied');
    }

    assert.equal((await openWith('once')).state, 'finished');

    const command = process.platform === 'win32' ? 'rmdir /s /q approval-target' : 'rm -rf approval-target';
    const results = Promise.all([
      open(),
      open(),
      open(child.id),
      runTool(sessionTool(ctx, session.id, 'shell'), 'one-shot', { command }),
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
    await decideApproval(
      request,
      expectPresent(parentTerminals[0], 'parent terminal approval').id,
      'session',
    );
    const stillPending = approvals.filter((approval) => !parentTerminals.includes(approval));
    assert.deepEqual(
      (await request('/approvals')).body.map(({ id }: { id: string }) => id),
      stillPending.map(({ id }) => id),
    );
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

    ctx.harnessApprovals.setMode(session.id, 'automatic');
    ctx.harnessApprovals.setMode(child.id, 'automatic');
    assert.equal((await open(child.id)).state, 'finished');
    const stale = sessionTool(ctx, child.id, 'terminal_open');
    const unlisten = ctx.on('conversation/permission-changed', () => {
      throw new Error('Faulty permission observer');
    });
    permissions.set(session.id, 'readOnly');
    unlisten();
    assert.equal((await runTool(stale, 'denied-terminal', {})).state, 'denied');
    permissions.set(session.id, 'normal');
    assert.deepEqual(await list(child.id), []);
    assert.equal((await open()).state, 'finished');
    ctx.harnessApprovals.setMode(session.id, 'standard');
    assert.deepEqual(await list(), []);
    ctx.harnessApprovals.setMode(session.id, 'automatic');
    assert.equal((await open()).state, 'finished');
    assert.deepEqual(await ctx.harnessSessions.delete([session.id]), [session.id, child.id]);
    const other = await ctx.harnessSessions.create();
    ctx.harnessApprovals.setMode(other.id, 'automatic');
    assert.equal((await open(other.id)).state, 'finished');
    await app.runtime.configuration.update([{ id: 'terminal', disabled: true }]);
    await app.runtime.configuration.update([{ id: 'terminal', disabled: false }]);
    assert.deepEqual(await list(other.id), []);
    assert.equal((await open(other.id)).state, 'finished');
    assert.deepEqual(await list(fork.id), []);
    assert.equal((await open(fork.id)).state, 'finished');
  },
);

test(
  'installed shell dialects render Unicode and a log fault closes the terminal and its jobs',
  { timeout: 35000 },
  async (t) => {
    const jobs = new Set<number>();
    // Registered before the fixture so a failing case kills its jobs before the server drains them.
    t.after(() => killJobs(jobs));
    const { app, paths, request } = await fixture(t);
    const ctx = app.runtime.ctx;
    const sessions = ctx.harnessSessions;
    const { id, workspaceId } = await sessions.create();
    ctx.harnessApprovals.setMode(id, 'automatic');
    const call = (name: string, args = {}) => terminalResult(ctx, id, name, args);
    const read = (terminalId: string, phase: string, accept: (output: string) => boolean, revision = 0) =>
      readUntil(ctx, id, terminalId, ({ output }) => accept(output), revision).catch((cause: unknown) => {
        throw new Error('Terminal did not reach ' + phase, { cause });
      });

    const posixPrompt = /[$#%] *$/;
    const bash = {
      prompt: posixPrompt,
      command: `export MH_PTY_TEST='中文'; printf 'SCOPE-%s\\n' "$MH_PTY_TEST"`,
    };
    const pwsh = {
      prompt: /PS [^>]*> *$/,
      command: "$env:MH_PTY_TEST = '中文'; [Console]::WriteLine('SCOPE-' + $env:MH_PTY_TEST)",
    };
    const probes: Record<string, typeof bash> = { bash, zsh: bash, pwsh, powershell: pwsh };
    for (const { id: shell, executable } of await shellCatalog(request)) {
      const probe = probes[shell];
      if (!executable || !probe) continue;
      const { id } = await call('terminal_open', { shell });
      try {
        // A started PTY can emit control sequences before the shell accepts the command.
        const ready = await read(id, shell + ' prompt', (output) => probe.prompt.test(output));
        await call('terminal_send', { id, input: probe.command + '\r', timeoutMs: 0 });
        await read(id, shell + ' Unicode output', (output) => output.includes('SCOPE-中文'), ready.revision);
      } catch (error) {
        await call('terminal_close', { id }).catch(() => {});
        throw error;
      }
      await call('terminal_close', { id });
    }

    const terminal = await call('terminal_open', {});
    const nativePrompt = process.platform === 'win32' ? /> *$/ : posixPrompt;
    const ready = await read(terminal.id, 'native shell prompt', (output) => nativePrompt.test(output));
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
    // Track each pid as soon as its mark appears, so a read that fails midway still kills both.
    const track = (output: string) => {
      const back = marks.exec(output)?.[1];
      const fore = front.exec(output)?.[1];
      if (back) jobs.add(Number(back));
      if (fore) jobs.add(Number(fore));
      return back !== undefined && fore !== undefined;
    };
    const { output: running } = await read(terminal.id, 'both job PID markers', track, ready.revision);
    const pids = [Number(marks.exec(running)?.[1]), Number(front.exec(running)?.[1])];
    const opening = sessionTool(ctx, id, 'terminal_open');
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
    jobs.clear();
  },
);
