import { stagedInput } from '../support/uploads.ts';
import { sendRun, readEventsUntil } from '../support/runs.ts';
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
      if (lastInput === 'Check invalid search arguments')
        return {
          tools: [
            { tool: 'grep', args: { pattern: 'text', limit: 1001 } },
            { tool: 'grep', args: { pattern: 'text', context: 21 } },
            { tool: 'grep', args: { pattern: 'text', glob: 'x'.repeat(513) } },
            { tool: 'grep', args: { pattern: '(?=text)' } },
          ],
        };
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
    const page = await home.text();
    const importMap = page.match(/<script type="importmap" nonce="[^"]+">(.*?)<\/script>/)?.[1];
    assert.ok(importMap);
    const { imports } = JSON.parse(importMap);
    const client = imports['@catyugu/mini-harness/transport/client'];
    assert.ok(client);
    const bundle = await fetch(base + client);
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
    const baseline = await (await get('/api/sessions/' + session.id + '/history')).json();
    const started = await post('/api/sessions/' + session.id + '/runs', {
      target: { leafId: null },
      message: 'Test native integration',
    });
    assert.equal(started.status, 202);
    const stream = await get(
      '/api/sessions/' + session.id + '/events?epoch=' + baseline.epoch + '&after=' + baseline.sequence,
    );
    assert.equal(stream.status, 200);
    const events = await readEventsUntil(
      stream,
      (event) => event.type === 'run' && event.run.state === 'completed',
    );
    const user = events
      .flatMap((event) => (event.type === 'branch' ? event.entries : []))
      .find((entry) => entry.type === 'message' && entry.role === 'user');
    assert.ok(user?.type === 'message' && user.role === 'user');
    assert.equal(user.text, 'Test native integration');
    assert.ok(
      events.some((event) => event.type === 'delta'),
      JSON.stringify(events),
    );
    const completed = events.at(-1);
    assert.ok(completed?.type === 'run' && completed.run.state === 'completed');
    assert.ok(mock.requests.length > 0);
    const tools = mock.requests[0]?.tools as {
      function: {
        name: string;
        description: string;
        parameters: {
          properties: Record<string, Record<string, unknown>>;
          required: string[];
          additionalProperties: boolean;
        };
      };
    }[];
    const grep = tools.find(({ function: tool }) => tool.name === 'grep')?.function;
    assert.ok(grep);
    assert.match(grep.description, /RE2.*no lookaround or backreferences/);
    const { properties, required, additionalProperties } = grep.parameters;
    assert.deepEqual(required, ['pattern']);
    assert.equal(additionalProperties, false);
    assert.equal(properties.pattern?.minLength, 1);
    assert.equal(properties.glob?.maxLength, 512);
    assert.equal(properties.limit?.maximum, 1000);
    assert.equal(properties.limit?.default, 100);
    assert.equal(properties.context?.maximum, 20);
    assert.equal(properties.context?.default, 0);
    assert.equal(properties.path?.default, '.');
    assert.equal(properties.literal?.default, false);
    assert.equal(properties.ignoreCase?.default, false);
    for (const field of Object.values(properties)) assert.equal(typeof field.description, 'string');

    const sessionPath = '/api/sessions/' + session.id;
    const stored = await (await get(sessionPath + '/history')).json();
    assert.equal((await (await get(sessionPath)).json()).title, 'Test native integration');
    assert.ok(stored.timeline.some((m: { role: string }) => m.role === 'assistant'));

    // Native skill command is resolved by the skills plugin, using the configured .mini-harness skill directory.
    const skillRun = await post('/api/sessions/' + session.id + '/runs', {
      message: '/skill:verification',
      target: { leafId: stored.leafId },
    });
    assert.equal(skillRun.status, 202);
    const skillRequest = await get(
      sessionPath + '/events?epoch=' + stored.epoch + '&after=' + stored.sequence,
    );
    assert.equal(skillRequest.status, 200);
    await readEventsUntil(skillRequest, (event) => event.type === 'run' && event.run.state === 'completed');
    const directory = await realpath(skillDir);
    assert.ok(
      mock.requests.some((request) =>
        JSON.stringify(request).includes(JSON.stringify(directory).slice(1, -1)),
      ),
    );
    assert.match(lastInput, /Verification reference contents/);

    await sendRun(app.runtime.ctx, session.id, 'Check invalid search arguments');
    const searchErrors = (mock.requests.at(-1)?.messages as { role: string; content: string }[])
      .filter((message) => message.role === 'tool')
      .slice(-4)
      .map((message) => message.content);
    assert.equal(searchErrors.length, 4);
    for (const error of searchErrors.slice(0, 3))
      assert.match(error, /Invalid arguments for grep: Schema mismatch/);
    assert.match(searchErrors[3]!, /(?:invalid|unsupported).*\(\?=/i);

    await sendRun(app.runtime.ctx, session.id, 'Load verification skill');
    assert.match(lastInput, /Verification reference contents/);

    await app.close();
    open = false;
    app = await createMiniHarnessServer(paths);
    open = true;
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: verification\ndescription: New description\n---\nChanged skill body',
    );
    const { harnessConversation: runs } = app.runtime.ctx;
    const part = await stagedInput(app.runtime.ctx, [
      {
        name: 'instruction.txt',
        mimeType: 'text/plain',
        bytes: Buffer.from('/skill:unavailable'),
      },
    ]);
    await sendRun(app.runtime.ctx, session.id, '', undefined, { compose: () => [part] });
    const sentAfterChange = JSON.stringify(mock.requests.at(-1));
    assert.match(sentAfterChange, /Mention the verification skill/);
    assert.match(sentAfterChange, /instruction\.txt/);
    assert.doesNotMatch(sentAfterChange, /\/skill:unavailable/);
    assert.doesNotMatch(sentAfterChange, /Changed skill body/);
    const child = await app.runtime.ctx.harnessSessions.create({ ownerId: session.id });
    await sendRun(app.runtime.ctx, child.id, '/skill:unavailable', undefined, { source: 'agent' });
    await assert.rejects(
      sendRun(app.runtime.ctx, child.id, '/skill:unavailable'),
      /Unknown skill: unavailable/,
    );
    await app.runtime.ctx.harnessSessions.delete([child.id]);
    for (let pending = runs.currentRun(session.id); pending; pending = runs.currentRun(session.id))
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
    assert.equal((await app.runtime.ctx.harnessSessions.list()).length, 0);
  },
);
