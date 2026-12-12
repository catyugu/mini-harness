import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniTabs', 'miniProjections', 'miniSlots', 'miniSessions', 'locale'],
  provide: ['miniFilePreview'],
  apply: setup,
};
