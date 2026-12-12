import { setup } from './browser/setup.tsx';

export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
