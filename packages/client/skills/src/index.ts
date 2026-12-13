import { skillEndpoints } from '@mini-harness/skills';
import { setup } from './browser/skill-picker.tsx';

export default {
  inject: ['miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  apply: setup,
};

export const clientEndpoints = Object.values(skillEndpoints);
