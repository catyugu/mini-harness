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
await credentials.modify('probe/same', () => ({ kind: 'grant', payload: 'remote' }));
await profile.editConfig('locale', () => ({ preference: 'zh' }), undefined, {
  target: 'home',
  version: profile.configuration('locale', 'home').version,
});
process.send!({ owner: owner.id, child: child.id });
await once(process, 'message');
process.send!(sessions.list().length);
await once(process, 'disconnect');
