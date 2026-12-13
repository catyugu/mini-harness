import { setup } from './browser/subagent-records.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'locale'],
  apply: setup,
};
