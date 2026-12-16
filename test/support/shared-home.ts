import { once } from 'node:events';
import { bootProfile } from '@mini-harness/profile';
import { getPaths } from '@mini-harness/platform/paths';

const { ctx } = await bootProfile('headless', getPaths(), { interactive: false, shutdown() {} });
const { harnessSessions: sessions, harnessCredentials: credentials, harnessProfile: profile } = ctx;
process.send!(sessions.list().length);
await once(process, 'message');
const owner = await sessions.create({ title: 'Remote' });
const child = await sessions.create({ ownerId: owner.id });
sessions.log(child.id).append({ type: 'plugin-record', namespace: 'probe', data: 'first' });
await credentials.modify('probe/remote', () => ({ kind: 'grant', payload: 'remote' }));
let rotated = false;
const refused = await credentials
  .modify('probe/same', () => {
    rotated = true;
    return { kind: 'grant', payload: 'remote' };
  })
  .then(
    () => false,
    (error) => error.code === 'conflict',
  );
await profile.editConfig('locale', () => ({ preference: 'zh' }), undefined, {
  target: 'home',
  version: profile.configuration('locale', 'home').version,
});
process.send!({ owner: owner.id, child: child.id, rotated, refused });
await once(process, 'message');
sessions.log(child.id).append({
  type: 'plugin-record',
  category: 'execution',
  namespace: 'runs/history',
  key: 'peer-run',
  data: {
    id: 'peer-run',
    sessionId: child.id,
    state: 'running',
    inputEntryId: null,
    sequence: 1,
    createdAt: new Date().toISOString(),
  },
});
process.send!(sessions.list().length);
await once(process, 'message');
const initialize = (data: string) =>
  sessions.createInitialized(
    {},
    {
      key: 'same-initialization',
      records: [{ type: 'plugin-record', category: 'state', namespace: 'generation', key: 'value', data }],
      attachments: [],
    },
  );
const old = await initialize('old');
process.send!(old.id);
await once(process, 'message');
await sessions.delete([old.id]);
process.send!((await initialize('new')).id);
await once(process, 'message');
process.send!(sessions.rename(owner.id, 'Remote during cleanup').title);
await once(process, 'disconnect');
