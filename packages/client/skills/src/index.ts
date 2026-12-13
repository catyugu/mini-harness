import { skillsRemote } from '@mini-harness/skills';
import { setup } from './browser/skill-picker.tsx';

export default {
  inject: [skillsRemote.key, 'miniSelection', 'miniProjections', 'miniComposer', 'miniSlots', 'locale'],
  apply: setup,
};
