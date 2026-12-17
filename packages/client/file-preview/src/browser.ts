import { setup } from './browser/preview.tsx';

export default {
  inject: ['miniTabs', 'miniProjections', 'miniSlots', 'locale'],
  provide: ['miniFilePreview'],
  apply: setup,
};
