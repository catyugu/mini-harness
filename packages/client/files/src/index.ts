import { fileEndpoints } from '@mini-harness/files';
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

export const clientEndpoints = Object.values(fileEndpoints);
