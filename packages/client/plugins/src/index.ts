import { pluginRemote } from '@mini-harness/plugins';
import { setup } from './browser/plugin-manager.tsx';

export default {
  inject: {
    'remote.plugins': pluginRemote,
    miniProjections: null,
    miniPages: null,
    miniBrowserProfile: null,
    miniSlots: null,
    locale: null,
  },
  apply: setup,
};
