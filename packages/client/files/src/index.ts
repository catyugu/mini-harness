import { setup } from './browser/workspace-files.tsx';

export default {
  inject: [
    'miniSelection',
    'miniWorkspaces',
    'miniProjections',
    'miniTabs',
    'miniComposer',
    'miniSlots',
    'locale',
  ],
  provide: ['miniFileTree'],
  apply: setup,
};
