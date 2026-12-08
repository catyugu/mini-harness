import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { fixture } from '../support/api-fixture.ts';
import { toolRecords } from '../support/runs.ts';
import type { ProjectionNotice } from '@mini-harness/transport/projection-notice';

test('workspace registration, session navigation and scoped tools leave an active run executing', async (t) => {
  let release: () => void = () => {
    throw new Error('Not started');
  };
  let entered: () => void = () => {
    throw new Error('Not started');
  };
  const held = new Promise<void>((done) => {
    release = done;
  });
  const waiting = new Promise<void>((done) => {
    entered = done;
  });
  const { root, paths, app, request, finish, base } = await fixture(t, async ({ messages }) => {
    const last = expectPresent(messages.at(-1), 'model message');
    if (last.content === 'Keep working') {
      entered();
      await held;
      return 'Done';
    }
    return last.role === 'tool'
      ? 'Written'
      : { tool: 'write', args: { path: 'isolated.txt', content: 'second workspace' } };
  });
  const first = '/workspaces/' + app.runtime.ctx.harnessWorkspaces.defaultId;
  await assert.rejects(
    app.runtime.ctx.harnessSessions.create({ workspaceId: 'f'.repeat(32) }),
    /Workspace not found/,
  );
  const next = join(root, 'second');
  mkdirSync(next);
  writeFileSync(join(next, 'note.txt'), 'only in second');
  const projectSkill = join(next, '.mini-harness', 'skills', 'second-project');
  mkdirSync(projectSkill, { recursive: true });
  writeFileSync(
    join(projectSkill, 'SKILL.md'),
    '---\nname: second-project\ndescription: A workspace Skill\n---\n\nUse this workspace.',
  );
  const cwd = realpathSync.native(paths.cwd);
  const { body: session } = await request(first + '/sessions', 'POST');
  await request('/sessions/' + session.id + '/runs', 'POST', {
    message: 'Keep working',
    target: { leafId: null },
  });
  try {
    await waiting;
    const { body: workspace, status } = await request('/workspaces', 'POST', { path: next });
    assert.equal(status, 201);
    const second = '/workspaces/' + workspace.id;
    const directories = await request('/workspaces/directories?path=' + encodeURIComponent(root));
    assert.ok(
      directories.body.directories.some(({ path }: { path: string }) => path === realpathSync.native(next)),
    );
    assert.ok(
      !directories.body.directories.some(
        ({ path }: { path: string }) => path === realpathSync.native(paths.home),
      ),
    );
    assert.ok(
      !(await request(first + '/skills')).body.some(
        ({ name }: { name: string }) => name === 'second-project',
      ),
    );
    const stream = await fetch(base + '/api/changes', { headers: { Authorization: 'Bearer ' + app.token } });
    const events = expectPresent(stream.body, 'workspace event stream')
      .pipeThrough(new TextDecoderStream())
      .getReader();
    let buffer = '';
    async function readNotice(): Promise<ProjectionNotice> {
      for (;;) {
        const end = buffer.indexOf('\n');
        if (end === -1) {
          buffer += expectPresent((await events.read()).value, 'projection notice');
          continue;
        }
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (line.trim()) return JSON.parse(line);
      }
    }
    try {
      const snapshot = await readNotice();
      assert.ok(snapshot.type === 'snapshot');
      const revision = expectPresent(snapshot.revisions.sessions, 'sessions revision');
      assert.ok(Number.isInteger(revision));
      const { body: other } = await request(second + '/sessions', 'POST');
      for (;;) {
        const event = await readNotice();
        if (event.type !== 'change' || event.domain !== 'sessions' || event.resourceId !== other.id) continue;
        assert.ok(event.revision > revision);
        break;
      }
      assert.equal(other.workspaceId, workspace.id);
      assert.equal(
        (await app.runtime.ctx.harnessSessions.create({ ownerId: other.id })).workspaceId,
        workspace.id,
      );
      await assert.rejects(
        app.runtime.ctx.harnessSessions.create({
          ownerId: other.id,
          workspaceId: session.workspaceId,
        }),
        /does not match its owner/,
      );
      assert.deepEqual(
        (await request(first + '/sessions')).body.map(({ id }: { id: string }) => id),
        [session.id],
      );
      assert.equal(
        (await request(second + '/files/preview?path=note.txt&sessionId=' + session.id)).status,
        404,
      );
      const preview = await request(second + '/files/preview?path=note.txt&sessionId=' + other.id);
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.text, 'only in second');
      await request('/sessions/' + other.id + '/runs', 'POST', {
        message: 'Write a file',
        target: { leafId: null },
      });
      assert.equal((await finish(other.id)).body.run.state, 'completed');
      assert.equal(readFileSync(join(next, 'isolated.txt'), 'utf8'), 'second workspace');
      assert.equal(existsSync(join(paths.cwd, 'isolated.txt')), false);
      const { body: history } = await request('/sessions/' + other.id + '/history');
      const write = expectPresent(
        toolRecords(history.timeline).find(({ kind }) => kind === 'write'),
        'file write record',
      ).content;
      assert.deepEqual(write.arguments, { path: 'isolated.txt', content: 'second workspace' });
      assert.equal((await request('/sessions/' + session.id + '/runs')).body.run.state, 'running');
      assert.equal((await request(second, 'PATCH', { name: 'Second project' })).body.name, 'Second project');
      assert.deepEqual(
        (await request('/workspaces', 'PUT', { ids: [workspace.id, session.workspaceId] })).body.map(
          ({ id }: { id: string }) => id,
        ),
        [workspace.id, session.workspaceId],
      );
      release();
      assert.equal((await finish(session.id)).body.run.state, 'completed');
      const unlisten = app.runtime.ctx.on('workspaces/changed', () => {
        throw new Error('Faulty workspace observer');
      });
      const removal = await request(first, 'DELETE');
      unlisten();
      assert.equal(removal.status, 200);
      assert.ok(removal.body.deleted.includes(session.id));
      assert.equal((await request(first + '/files/tree')).status, 404);
      assert.equal((await request('/sessions/' + session.id)).status, 404);
      assert.ok(existsSync(paths.cwd), 'Delete never removes user workspace files');
      assert.equal((await request('/workspaces', 'POST', { path: cwd })).body.id, session.workspaceId);
      assert.deepEqual((await request(first + '/sessions')).body, []);
    } finally {
      await events.cancel();
    }
  } finally {
    release();
  }
});

test('workspace removal requires the authoritative session provider', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.ctx;
  const workspaces = ctx.harnessWorkspaces;
  const workspaceId = expectPresent(workspaces.defaultId, 'startup workspace');
  const session = await ctx.harnessSessions.create({ workspaceId });
  await app.runtime.configuration.update({ plugins: [{ id: 'sessions', disabled: true }] });
  await assert.rejects(workspaces.remove(workspaceId), /Session removal authority is unavailable/);
  assert.equal(workspaces.get(workspaceId).id, workspaceId);
  await app.runtime.configuration.update({ plugins: [{ id: 'sessions', disabled: false }] });
  assert.equal(ctx.harnessSessions.get(session.id)?.workspaceId, workspaceId);
  assert.deepEqual((await workspaces.remove(workspaceId)).deleted, [session.id]);
  assert.equal(ctx.harnessSessions.get(session.id), undefined);
});
