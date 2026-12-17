import type { ModelOptions } from '@mini-harness/llm';
import { recordIn, type SessionEntry } from '@mini-harness/session-log';

export interface SessionEvent extends ModelOptions {
  namespace: string;
  key: string;
  title: string;
  text: string;
}

export type SessionEventIdentity = Pick<SessionEvent, 'namespace' | 'key'>;
export const sessionEventNamespace = 'runs/event';
export const eventKey = (event: Pick<SessionEvent, 'namespace' | 'key'>) =>
  JSON.stringify([event.namespace, event.key]);

export function sessionEvent(entry: SessionEntry | undefined) {
  return recordIn<SessionEvent>(entry, sessionEventNamespace)?.data;
}
