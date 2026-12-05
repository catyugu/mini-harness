import { sendRun } from '../support/runs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { createMiniHarnessServer } from '../support/profile.ts';
import { createMockProvider, createFixturePaths } from '../support/mock-provider.ts';

test(
  'native agent through HTTP: streaming, persistence, Skills, export and permanent delete',
  { timeout: 60000 },
  async (t) => {
    let lastInput = '';
    const mock = await createMockProvider(({ messages }) => {
      lastInput = messages.at(-1)?.content ?? '';
      if (lastInput === 'Load verification skill')
        return { tool: 'load_skill', args: { name: 'verification' } };
      const reference = /directory="([^"]+)"/.exec(lastInput)?.[1];
      if (reference && lastInput.includes('references/checklist.txt'))
        return { tool: 'read', args: { path: join(reference, 'references', 'checklist.txt') } };
      return 'Mock response';
    });
    t.after(() => mock.close());
    const { root, paths } = createFixturePaths(mock.url);
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const skillDir = join(paths.home, 'skills', 'verification');
    mkdirSync(join(skillDir, 'references'), { recursive: true });
    writeFileSync(join(skillDir, 'references', 'checklist.txt'), 'Verification reference contents');
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: verification\ndescription: Verify the test harness on request.\n---\n\n# Verification\n\nMention the verification skill after reading references/checklist.txt.\n',
    );

    let app = await createMiniHarnessServer(paths);
    let open = true;
    t.after(async () => {
      if (open) await app.close();
    });
    const port = await app.listen(0);
    const base = 'http://127.0.0.1:' + port;
    const headers = { Authorization: 'Bearer ' + app.token, 'Content-Type': 'application/json' };
    const get = (path: string) => fetch(base + path, { headers });
    const post = (path: string, payload: unknown) =>
      fetch(base + path, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

    assert.equal((await fetch(base + '/api/bootstrap')).status, 401);
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    const bundle = await fetch(base + '/packages/ui-runtime/src/browser/http.js');
    assert.equal(bundle.status, 200);

    const bootstrap = await (await get('/api/models')).json();
    assert.ok(
      bootstrap.models.some(
        (m: { provider: string; id: string }) => m.provider === 'local-mock' && m.id === 'mock-model',
      ),
    );

    const created = await post('/api/sessions', {});
    assert.equal(created.status, 201);
    const session = await created.json();
    const started = await post('/api/sessions/' + session.id + '/runs', {
      message: 'Test native integration',
    });
    assert.equal(started.status, 202);
    const { taskId: runId } = await started.json();
    const stream = await get('/api/sessions/' + session.id + '/events?run=' + runId);
    assert.equal(stream.status, 200);
    const raw = await stream.text();
    const events = raw
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const user = events.find((event) => event.type === 'user');
    assert.deepEqual(user.message.content, [{ type: 'text', text: 'Test native integration' }]);
    assert.equal(Object.hasOwn(user, 'text'), false);
    assert.ok(
      events.some((event) => event.type === 'delta'),
      raw,
    );
    assert.equal(events.find((event) => event.type === 'complete')?.text, 'Mock response');
    assert.equal(
      events.some((event) => event.type === 'error'),
      false,
      raw,
    );
    assert.ok(mock.requests.length > 0);

    const sessionPath = '/api/sessions/' + session.id;
    const stored = await (await get(sessionPath + '/history')).json();
    assert.equal((await (await get(sessionPath)).json()).title, 'Test native integration');
    assert.ok(stored.timeline.some((m: { role: string }) => m.role === 'assistant'));

    // Native skill command is resolved by the skills plugin, using the configured .mini-harness skill directory.
    const skillRun = await post('/api/sessions/' + session.id + '/runs', { message: '/skill:verification' });
    assert.equal(skillRun.status, 202);
    const skillRequest = await get(
      '/api/sessions/' + session.id + '/events?run=' + (await skillRun.json()).taskId,
    );
    assert.equal(skillRequest.status, 200);
    assert.equal((await skillRequest.text()).includes('"type":"error"'), false);
    const directory = await realpath(skillDir);
    assert.ok(
      mock.requests.some((request) =>
        JSON.stringify(request).includes(JSON.stringify(directory).slice(1, -1)),
      ),
    );
    assert.match(lastInput, /Verification reference contents/);

    await sendRun(app.runtime.plugins.ctx, session.id, 'Load verification skill');
    assert.match(lastInput, /Verification reference contents/);

    await app.close();
    open = false;
    app = await createMiniHarnessServer(paths);
    open = true;
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: verification\ndescription: New description\n---\nChanged skill body',
    );
    const { harnessConversationExecution: runs } = app.runtime.plugins.ctx;
    await sendRun(app.runtime.plugins.ctx, session.id, '', undefined, {
      attachments: [
        {
          name: 'instruction.txt',
          mimeType: 'text/plain',
          data: Buffer.from('/skill:unavailable').toString('base64'),
        },
      ],
    });
    const sentAfterChange = JSON.stringify(mock.requests.at(-1));
    assert.match(sentAfterChange, /Mention the verification skill/);
    assert.match(sentAfterChange, /\/skill:unavailable/);
    assert.doesNotMatch(sentAfterChange, /Changed skill body/);
    const child = app.runtime.plugins.ctx.harnessSessions.create({ parentId: session.id });
    await sendRun(app.runtime.plugins.ctx, child.id, '/skill:unavailable', undefined, { source: 'agent' });
    await assert.rejects(
      sendRun(app.runtime.plugins.ctx, child.id, '/skill:unavailable'),
      /Unknown skill: unavailable/,
    );
    await app.runtime.plugins.ctx.harnessSessions.delete([child.id]);
    for (let pending = runs.current(session.id); pending; pending = runs.current(session.id))
      await pending.result;

    // Use the new server's token after restart.
    const newPort = await app.listen(0);
    const newBase = 'http://127.0.0.1:' + newPort;
    const nextHeaders = { Authorization: 'Bearer ' + app.token, 'Content-Type': 'application/json' };
    const restored = await (await fetch(newBase + sessionPath + '/history', { headers: nextHeaders })).json();
    const metadata = await (await fetch(newBase + sessionPath, { headers: nextHeaders })).json();
    assert.equal(metadata.title, 'Test native integration');
    assert.ok(restored.timeline.some((message: { role: string }) => message.role === 'assistant'));
    const exported = await fetch(newBase + '/api/sessions/export', {
      method: 'POST',
      headers: nextHeaders,
      body: JSON.stringify({ ids: [session.id] }),
    });
    assert.equal(exported.status, 200);
    const document = await exported.json();
    assert.equal(document.sessions[0].id, session.id);
    assert.ok(document.sessions[0].log.includes('"namespace":"conversation/message"'));

    const deleted = await fetch(newBase + '/api/sessions/delete', {
      method: 'POST',
      headers: nextHeaders,
      body: JSON.stringify({ ids: [session.id] }),
    });
    assert.equal(deleted.status, 200);
    assert.equal((await deleted.json()).deleted[0], session.id);
    assert.equal((await app.runtime.plugins.ctx.harnessSessions.list()).length, 0);
  },
);
