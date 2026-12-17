import { filesRemote } from './index.ts';
import { setup } from './browser/workspace-files.tsx';

export type { DirectoryProps } from './browser/tree.tsx';
export type { DirectorySnapshot, FileEntry } from './browser/data.ts';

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
