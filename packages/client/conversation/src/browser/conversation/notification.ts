import type { MessageOrigin } from '@mini-harness/input/message';

import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

export function notificationLabel(origin: MessageOrigin | undefined, t: TranslateNS<'conversation'>) {
  if (origin && origin.source !== 'user') return origin.label ?? t('pluginMessage');
}
