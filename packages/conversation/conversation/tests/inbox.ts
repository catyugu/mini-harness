import { inboxRecord, type InboxItem } from '@mini-harness/conversation-inbox';
import type { SessionLogPort } from '@mini-harness/session-log';

export function seedInbox(log: SessionLogPort, item: Pick<InboxItem, 'id' | 'mode' | 'text'>) {
  log.append(
    inboxRecord({
      type: 'enqueue',
      item: { ...item, origin: { source: 'user' }, original: { userText: item.text }, imageCount: 0 },
    }),
  );
}
