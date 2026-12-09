import {
  recordIn,
  type SessionEntry,
  type SessionLogReader,
  type SessionLogPort,
} from '@mini-harness/sessions/log-api';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';

export interface SessionEvent {
  namespace: string;
  key: string;
  title: string;
  text: string;
}

const namespace = 'runs/event';
const deliveryNamespace = 'runs/event-delivery';
const eventKey = (event: Pick<SessionEvent, 'namespace' | 'key'>) =>
  JSON.stringify([event.namespace, event.key]);

export function sessionEvent(entry: SessionEntry | undefined) {
  return recordIn<SessionEvent>(entry, namespace)?.data;
}

export function hasEvent(log: SessionLogReader, event: Pick<SessionEvent, 'namespace' | 'key'>) {
  return log.latest(namespace, eventKey(event)) !== undefined;
}

export function postEvent(log: SessionLogPort, event: SessionEvent) {
  if (
    log.branch().some((entry) => {
      const existing = sessionEvent(entry);
      return existing && eventKey(existing) === eventKey(event);
    })
  )
    return;
  log.append({
    type: 'plugin-record',
    namespace,
    key: eventKey(event),
    data: event,
    displays: [
      {
        owner: { pluginId: event.namespace, instanceId: event.namespace },
        kind: 'event',
        title: event.title,
        source: ['data', 'text'],
      },
    ],
  });
}

interface EventDelivery {
  eventIds: string[];
  runId: string;
  selection: ResolvedModelOptions;
}

export function eventDelivery(entry: SessionEntry | undefined) {
  return recordIn<EventDelivery>(entry, deliveryNamespace)?.data;
}

export function pendingEvents(log: SessionLogReader) {
  const pending = new Set<string>();
  for (const entry of log.branch()) {
    if (sessionEvent(entry)) pending.add(entry.id);
    else for (const id of eventDelivery(entry)?.eventIds ?? []) pending.delete(id);
  }
  return [...pending];
}

export function deliverEvents(log: SessionLogPort, runId: string, selection: ResolvedModelOptions) {
  const eventIds = pendingEvents(log);
  if (!eventIds.length) return false;
  const data: EventDelivery = { eventIds, runId, selection };
  log.append({ type: 'plugin-record', namespace: deliveryNamespace, data });
  return true;
}

export function eventMessage(log: SessionLogReader, entry: SessionEntry): NativeUserMessage | undefined {
  const delivery = eventDelivery(entry);
  if (!delivery) return;
  const content = delivery.eventIds.map((id) => {
    const event = sessionEvent(log.entry(id));
    if (!event) throw new Error('Missing conversation event: ' + id);
    return { type: 'text' as const, text: event.text };
  });
  return { role: 'user', content, timestamp: Date.parse(entry.timestamp) };
}
