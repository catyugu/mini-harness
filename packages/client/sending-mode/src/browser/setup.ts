import { registerSendingModeView } from './sending-mode-view.tsx';

export default {
  inject: ['miniConfig', 'miniSlots', 'locale'],
  apply: registerSendingModeView,
};
