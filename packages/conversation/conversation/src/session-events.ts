import { defineProjection } from '@mini-harness/sessions/projection';
import type { Sessions } from '@mini-harness/sessions/records';
import { storedMessage } from './tool-journal.ts';
import {
  recordIn,
  type SessionEntry,
  type SessionLogReader,
  type SessionLogPort,
} from '@mini-harness/sessions/log-api';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { ModelOptions, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';

export interface SessionEvent extends ModelOptions {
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

export function hasEvent(sessions: Sessions, id: string, event?: Pick<SessionEvent, 'namespace' | 'key'>) {
  if (!event) return sessions.historyPosition(id)?.hasRecords(namespace) === true;
  return sessions.pluginRecords(id, namespace, { key: eventKey(event) }).length > 0;
}

export function postEvent(log: SessionLogPort, event: SessionEvent) {
  if (eventProjection(log).keys.has(eventKey(event))) return;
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

const eventProjection = defineProjection({
  source: 'branch',
  initial: () => ({
    keys: new Set<string>(),
    pending: new Map<string, string>(),
    acknowledged: new Set<string>(),
    delivered: new Set<string>(),
  }),
  apply(state, entry, log) {
    const event = sessionEvent(entry);
    if (event) {
      const key = eventKey(event);
      state.keys.add(key);
      if (!state.acknowledged.has(key)) state.pending.set(key, entry.id);
      return;
    }
    const delivery = eventDelivery(entry);
    if (delivery) {
      for (const id of delivery.eventIds) state.delivered.add(id);
      return;
    }
    const message = storedMessage(log, entry)?.message;
    if (message?.role !== 'toolResult' || message.state !== 'finished') return;
    for (const event of message.acknowledgedEvents ?? []) {
      const key = eventKey(event);
      state.acknowledged.add(key);
      state.pending.delete(key);
    }
  },
  view: (state) => state,
});

export function pendingEvents(log: SessionLogReader) {
  const { pending, delivered } = eventProjection(log);
  return [...pending.values()].filter((id) => !delivered.has(id));
}

export function deliverEvents(
  log: SessionLogPort,
  runId: string,
  select: (options: ModelOptions) => ResolvedModelOptions,
) {
  const eventIds = pendingEvents(log);
  if (!eventIds.length) return false;
  const options: ModelOptions = {};
  for (const id of eventIds) {
    const event = sessionEvent(log.entry(id))!;
    if (event.model !== undefined) options.model = event.model;
    if (event.thinkingLevel !== undefined) options.thinkingLevel = event.thinkingLevel;
  }
  const data: EventDelivery = { eventIds, runId, selection: select(options) };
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
