import { setup } from './browser/setup.tsx';

export default { inject: ['miniTabs', 'miniSlots', 'miniProjections', 'locale'], apply: setup };
