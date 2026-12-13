import { terminalEndpoints } from '@mini-harness/terminal';
import { registerToolViews } from './browser/tool-views.tsx';

export default { inject: ['miniSlots', 'locale'], apply: registerToolViews };

export const clientEndpoints = Object.values(terminalEndpoints);
