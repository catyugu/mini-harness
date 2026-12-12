import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniSessions', 'miniProjections', 'miniSlots', 'locale'],
  apply: setup,
};
