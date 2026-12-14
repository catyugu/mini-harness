import { setup } from './browser/appearance.tsx';

export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: setup };
