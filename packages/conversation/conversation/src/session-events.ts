import { defineProjection } from '@mini-harness/sessions/projection';
import type { Sessions } from '@mini-harness/sessions';
import { toolEventAcknowledgements } from './tool-journal.ts';
import type { Context } from '@mini-harness/cordis';
import { scopeTarget } from '@mini-harness/scopes';
import type { ResolvedTool, ToolExecutionFact } from '@mini-harness/tools';
import {
  recordIn,
  type SessionEntry,
  type SessionLogReader,
  type SessionLogPort,
} from '@mini-harness/sessions/log-api';
import type { NativeUserMessage } from '@mini-harness/llm';
import type { ModelOptions, ResolvedModelOptions } from '@mini-harness/llm';

export interface SessionEvent extends ModelOptions {
  namespace: string;
  key: string;
  title: string;
  text: string;
}

export type SessionEventIdentity = Pick<SessionEvent, 'namespace' | 'key'>;
type ToolAcknowledgementSource = Readonly<{ sessionId: string; runId: string; leafId: string | null }>;

declare module '@mini-harness/cordis' {
  interface Events {
    /** The event owner acknowledges a successfully settled invocation, not a transformed result. */
    'conversation/tool-acknowledgements'(
      source: ToolAcknowledgementSource,
      fact: ToolExecutionFact,
    ): readonly SessionEventIdentity[] | undefined;
  }
}

export function toolAcknowledgements(ctx: Context, tool: ResolvedTool | undefined) {
  if (!tool)
    return (_source: ToolAcknowledgementSource, _fact: ToolExecutionFact): SessionEventIdentity[] => [];
  const { fiber } = tool.binding;
  const activation = fiber.signal;
  return (source: ToolAcknowledgementSource, fact: ToolExecutionFact) => {
    const events: SessionEventIdentity[] = [];
    if (tool.name !== fact.toolName) throw new Error('Tool settlement does not match its binding');
    if (fact.state !== 'finished') return events;
    Object.freeze(source);
    for (const { context, callback } of ctx.events.listeners(
      'conversation/tool-acknowledgements',
      scopeTarget(ctx),
    )) {
      if (context.fiber !== fiber || context.fiber.signal !== activation) continue;
      try {
        const contribution = callback(source, structuredClone(fact));
        if (!contribution) continue;
        if (
          contribution.some(
            (event) => !event || typeof event.namespace !== 'string' || typeof event.key !== 'string',
          )
        )
          throw new Error('Invalid session event acknowledgement');
        events.push(...contribution);
      } catch (error) {
        context.logger.warn('Tool acknowledgement failed: %s', String(error));
      }
    }
    return events;
  };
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
  apply(state, entry) {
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
    for (const event of toolEventAcknowledgements(entry)) {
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
