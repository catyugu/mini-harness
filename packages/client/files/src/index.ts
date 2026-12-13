import { filesRemote } from '@mini-harness/files';
import { setup } from './browser/workspace-files.tsx';

export default {
  inject: [
    filesRemote.key,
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
