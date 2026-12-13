import { backgroundRemote } from '@mini-harness/background';
import { setup } from './browser/activity.tsx';

export default {
  inject: {
    'remote.background': backgroundRemote,
    miniSelection: null,
    miniSessions: null,
    miniSlots: null,
    miniProjections: null,
    locale: null,
  },
  apply: setup,
};
