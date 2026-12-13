import { setup } from './browser/question-view.tsx';

export default {
  inject: ['miniSessions', 'miniProjections', 'miniSlots', 'locale'],
  apply: setup,
};
