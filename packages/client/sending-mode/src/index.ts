import { registerSendingModeView } from './browser/sending-mode-view.tsx';

export default {
  inject: ['miniConfig', 'miniSlots', 'miniSettings', 'locale'],
  apply: registerSendingModeView,
};
