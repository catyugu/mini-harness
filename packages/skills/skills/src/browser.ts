import { skillsRemote } from './shared.ts';
import { setup } from './browser/skill-picker.tsx';

export default {
  inject: {
    'remote.skills': skillsRemote,
    miniSelection: null,
    miniProjections: null,
    miniComposer: null,
    miniSlots: null,
    locale: null,
  },
  apply: setup,
};
