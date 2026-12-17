import { setup } from './browser/session-actions.tsx';

export default {
  inject: ['miniSlots', 'locale', 'miniComposer', 'miniSelection', 'miniSessions'],
  apply: setup,
};
