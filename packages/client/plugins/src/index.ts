import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniProjections', 'miniPages', 'miniBrowserProfile', 'miniSlots', 'locale'],
  apply: setup,
};
