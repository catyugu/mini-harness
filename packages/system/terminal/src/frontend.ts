import { registerToolViews } from './browser/tool-views.tsx';

export default { inject: ['miniSlots', 'locale'], apply: registerToolViews };
