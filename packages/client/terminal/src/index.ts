import { registerToolViews } from './browser/setup.tsx';

export default { inject: ['miniSlots', 'locale'], apply: registerToolViews };
