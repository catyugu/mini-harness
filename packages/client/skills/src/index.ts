import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  apply: setup,
};
