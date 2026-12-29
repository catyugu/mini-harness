import { seedInbox } from './inbox.ts';
import { sendRun, expectPresent, fixture, writePlugin } from '@mini-harness/test-support';
import { isViewMessage } from '@mini-harness/conversation-stream';
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('input contributions run at delivery in stable order and keep the submitted text', async (t) => {
  const { app, paths, mock, request } = await fixture(t, ({ messages }) => {
    const text = messages.at(-1)?.content;
    appendFileSync(join(paths.home, 'inputs.log'), 'model ' + text + '\n');
    return 'Done';
  });
  const trace = join(paths.home, 'inputs.log');
  const inputZEntry = writePlugin(
    paths.plugins,
    'input-z',
    `
import { appendFileSync } from 'node:fs';
export const provide = ['inputTransform'];
export const apply = (ctx) => {
      ctx.provide('inputTransform', true);
      ctx.on("runs/prepare-input", (content, { original }) => {
        appendFileSync(${JSON.stringify(trace)}, 'prepare ' + original.userText + '\\n');
        if (original.userText === 'Blocked') throw new Error('fixture input denied');
        return [...content, { type: 'text', text: '[z]' }];
      });
    };
`,
  );
  const inputAEntry = writePlugin(
    paths.plugins,
    'input-a',
    `
export const inject = ['inputTransform'];
export const apply = (ctx) => {
      ctx.on("runs/prepare-input", (content) => [...content, { type: 'text', text: '[a]' }]);
    };
`,
  );
  await request.configure([
    { insert: [{ ...inputZEntry, disabled: false }] },
    { insert: [{ ...inputAEntry, disabled: false }] },
  ]);
  const { ctx } = app.runtime;
  const registry = ctx.harnessSessions;
  const session = await registry.create();
  const log = registry.log(session.id);
  seedInbox(log, { id: 'blocked', mode: 'queue', text: 'Blocked' });
  seedInbox(log, { id: 'recovered', mode: 'queue', text: 'Recovered' });
  await sendRun(ctx, session.id, 'Manual', undefined, { mode: 'queue' });
  await ctx.harnessConversation.currentRun(session.id)?.result;
  assert.deepEqual(readFileSync(trace, 'utf8').trimEnd().split('\n'), [
    'prepare Blocked',
    'prepare Recovered',
    'model Recovered[z][a]',
    'prepare Manual',
    'model Manual[z][a]',
  ]);
  assert.ok(ctx.harnessConversation.snapshot(session.id).inputs.every(({ state }) => state === 'failed'));
  assert.match(
    expectPresent(
      ctx.harnessConversation
        .snapshot(session.id)
        .inputs.filter((entry) => entry.state === 'failed')
        .find((entry) => entry.id === 'blocked'),
      'rejected queue item',
    ).reason,
    /fixture input denied/,
  );
  const messages = app.runtime.ctx.harnessConversation
    .history(session.id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
  assert.deepEqual(
    messages.map(({ text }) => text),
    ['Recovered', 'Manual'],
  );

  ctx.harnessConversation.revise(session.id, {
    sourceEntryId: expectPresent(messages.at(-1)?.id, 'edited message'),
    expectedLeafId: app.runtime.ctx.harnessConversation.history(session.id).leafId,
    message: 'Edited',
  });
  await ctx.harnessConversation.currentRun(session.id)?.result;
  assert.match(readFileSync(trace, 'utf8'), /prepare Edited\nmodel Edited\[z\]\[a\]\n$/);
  const before = mock.requests.length;
  await assert.rejects(sendRun(ctx, session.id, 'Blocked'), /fixture input denied/);
  assert.equal(mock.requests.length, before);
  assert.doesNotMatch(
    JSON.stringify(app.runtime.ctx.harnessConversation.history(session.id).timeline.filter(isViewMessage)),
    /Blocked|lost|Manual/,
  );
});
