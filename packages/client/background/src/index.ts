import { setup } from './browser/activity.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'miniProjections', 'locale'],
  apply: setup,
};
