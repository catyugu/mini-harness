import { filesRemote } from '@mini-harness/files';
import { setup } from './browser/workspace-files.tsx';

export default {
  inject: {
    'remote.files': filesRemote,
    miniSelection: null,
    miniWorkspaces: null,
    miniProjections: null,
    miniTabs: null,
    miniComposer: null,
    miniSlots: null,
    locale: null,
  },
  provide: ['miniFileTree'],
  apply: setup,
};
