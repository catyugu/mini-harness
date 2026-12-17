import { exportHistory } from '@mini-harness/sessions/jsonl';
import { conversationHistory, sendRun, activeRunCount } from '../support/runs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixture } from '../support/api-fixture.ts';
test('an extension owns its authenticated routes and native branch records without starting an agent', async (t) => {
  const { app, paths, request } = await fixture(t);
  const folder = join(paths.plugins, 'records');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'plugin.js'),
    `
export const inject = ["harnessRoutes","harnessSessions"];

export const apply = (ctx) => {
    ctx.harnessRoutes.raw('POST', '/api/extensions/records/entries', async ({ body }) => {
      const { id, value } = await body();
      return ctx.harnessSessions.records(id, { pluginId: 'records', instanceId: 'records' }).append(value, { kind: 'progress', title: 'Progress', content: 'Browser summary' });
    });
    ctx.harnessRoutes.raw('GET', '/api/extensions/records/entries', ({ url }) => ctx.harnessSessions.records(url.searchParams.get('id'), { pluginId: 'records', instanceId: 'records' }).list());
    ctx.harnessRoutes.raw('GET', '/api/extensions/records/notes', ({ url }) => ctx.harnessSessions.records(url.searchParams.get('id'), { pluginId: 'records', instanceId: 'records' }).list().map(({ data }) => data.note));
  };
`,
  );
  const toggle = (enabled: boolean) =>
    request('/settings', 'PATCH', {
      patches: [
        app.runtime.settings.plugins.some(({ id }) => id === 'records')
          ? { id: 'records', disabled: !enabled }
          : { insert: [{ id: 'records', name: '../../plugins/records/plugin.js', disabled: !enabled }] },
      ],
    });
  assert.equal((await toggle(true)).status, 200);
  const { body: session } = await request('/sessions', 'POST', {});
  await sendRun(app.runtime.ctx, session.id, 'Persist this conversation');
  const route = '/extensions/records/entries';
  const value = { note: 'stored by the plugin' };
  const beforePluginRecords = conversationHistory(app.runtime.ctx, session.id).leafId;
  const notes = '/extensions/records/notes?id=' + session.id;
  const added = await request(route, 'POST', { id: session.id, value });
  assert.equal(added.status, 200);
  assert.deepEqual((await request(notes)).body, [value.note]);
  assert.equal((await toggle(false)).status, 200);
  assert.equal((await request(route + '?id=' + session.id)).status, 404);
  assert.deepEqual(
    (await request('/sessions/' + session.id + '/history')).body.timeline.filter(
      ({ type }: { type: string }) => type === 'record',
    ),
    [
      {
        id: added.body,
        plugin: 'records',
        instanceId: 'records',
        type: 'record',
        kind: 'progress',
        title: 'Progress',
        content: 'Browser summary',
      },
    ],
  );

  assert.equal((await toggle(true)).status, 200);
  const { body: entries } = await request(route + '?id=' + session.id);
  assert.deepEqual(
    entries.map(({ id, data }: { id: string; data: unknown }) => ({ id, data })),
    [{ id: added.body, data: value }],
  );
  assert.equal(activeRunCount(app.runtime.ctx), 0);
  const [exported] = app.runtime.ctx.harnessSessions.export([session.id]);
  assert.ok(exported);
  const saved = exportHistory(exported.record, exported.log.entries());
  assert.ok(
    saved
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .some(
        (entry) =>
          entry.type === 'plugin-record' &&
          entry.namespace === 'plugin:records' &&
          entry.data.note === value.note,
      ),
  );
  const fetched = (await request('/sessions/' + session.id + '/history')).body;
  assert.equal(
    fetched.timeline.some((message: { content: unknown }) => JSON.stringify(message).includes(value.note)),
    false,
  );
  const log = app.runtime.ctx.harnessSessions.log(session.id);
  log.select(beforePluginRecords, conversationHistory(app.runtime.ctx, session.id).leafId);
  assert.deepEqual((await request(notes)).body, []);
  assert.deepEqual(
    (await request('/sessions/' + session.id + '/history')).body.timeline.filter(
      ({ type }: { type: string }) => type === 'record',
    ),
    [],
  );
  assert.ok(log.entries().some(({ id }) => id === added.body));
});
