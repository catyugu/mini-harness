import { backgroundEndpoints } from '@mini-harness/background';
import { setup } from './browser/activity.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniSlots', 'miniProjections', 'locale'],
  apply: setup,
};

export const clientEndpoints = Object.values(backgroundEndpoints);
