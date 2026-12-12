import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniConfig', 'miniComposer', 'locale'],
  provide: ['miniApprovals'],
  apply: setup,
};
