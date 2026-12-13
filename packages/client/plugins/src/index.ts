import { setup } from './browser/plugin-manager.tsx';

export default {
  inject: ['miniProjections', 'miniPages', 'miniBrowserProfile', 'miniSlots', 'locale'],
  apply: setup,
};
