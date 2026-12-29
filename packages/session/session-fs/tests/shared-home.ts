import { messageRecord } from '@mini-harness/session-transcript';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { bootProfile } from '@mini-harness/profile';
import { savedInput } from '@mini-harness/test-support';
import { getPaths } from '@mini-harness/environment';

const paths = getPaths();
const { ctx } = await bootProfile('headless', paths, { interactive: false, shutdown() {} });
const { harnessSessions: sessions, harnessCredentials: credentials, harnessProfile: profile } = ctx;
const report = (value: number | string | { owner: string; child: string }) => {
  process.send!(value);
  return once(process, 'message');
};
await report(sessions.list().length);
const owner = await sessions.create({ title: 'Remote' });
const child = await sessions.create({ ownerId: owner.id });
const log = sessions.log(child.id);
log.append({ type: 'plugin-record', namespace: 'probe', data: 'first' });
await credentials.modify('probe/remote', () => ({ kind: 'grant', payload: 'remote' }));
await assert.rejects(
  credentials.modify('probe/same', () => assert.fail('Overlapping refresh')),
  { code: 'conflict' },
);
await profile.editConfig('locale', () => ({ preference: 'zh' }), undefined, {
  target: 'home',
  version: profile.configuration('locale', 'home').version,
});
await report({ owner: owner.id, child: child.id });
log.append({
  type: 'plugin-record',
  namespace: 'runs/history',
  category: 'execution',
  key: 'fixture-run',
  data: {
    id: 'fixture-run',
    inputEntryId: null,
    sessionId: child.id,
    state: 'running',
    sequence: 1,
    createdAt: new Date().toISOString(),
  },
});
await report(sessions.list().length);
const seed = (data: string) =>
  sessions.create(
    { workspaceId: null },
    {
      key: 'same-initialization',
      prepare: () => [
        { type: 'plugin-record', category: 'state', namespace: 'generation', key: 'value', data },
      ],
    },
  );
const { id } = await seed('old');
await report(id);
await sessions.delete([id]);
await report((await seed('new')).id);
const added = await sessions.create({ ownerId: id });
const part = await savedInput(ctx, [
  { name: 'shared.txt', mimeType: 'text/plain', bytes: Buffer.from('durable') },
]);
sessions.log(added.id).append(
  messageRecord({
    runId: 'shared',
    message: { role: 'user', content: [{ type: 'text', text: 'shared' }], timestamp: 1 },
    presentation: { userText: 'shared', attachments: part.data },
    origin: { source: 'user' },
  }),
);
await report(added.id);
ctx.on('profile/scopes-forgotten', () => report('hidden').then(() => {}));
await sessions.delete([id]);
