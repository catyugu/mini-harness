import { contextEndpoints } from '@mini-harness/context-management';
import { setup } from './browser/context-panel.tsx';

export default { inject: ['miniSlots', 'locale'], apply: setup };

export const clientEndpoints = Object.values(contextEndpoints);
