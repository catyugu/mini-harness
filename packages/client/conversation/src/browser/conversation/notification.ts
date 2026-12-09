import type { MessageOrigin } from '@mini-harness/input/message-types';

export function notificationLabel(origin?: MessageOrigin) {
  if (origin && origin.source !== 'user') return origin.label ?? 'Plugin message';
}
