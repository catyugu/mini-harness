import { backgroundRemote } from '@mini-harness/background';
import { setup } from './browser/activity.tsx';

export default {
  inject: [backgroundRemote.key, 'miniSelection', 'miniSessions', 'miniSlots', 'miniProjections', 'locale'],
  apply: setup,
};
