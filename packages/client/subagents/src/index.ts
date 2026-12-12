import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'locale'],
  apply: setup,
};
