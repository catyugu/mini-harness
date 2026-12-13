import { setup } from './browser/preview.tsx';

export default {
  inject: ['miniTabs', 'miniProjections', 'miniSlots', 'miniSessions', 'locale'],
  provide: ['miniFilePreview'],
  apply: setup,
};
