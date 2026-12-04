import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/plugin-api/selection';
import { validateNativeMessage } from '@mini-harness/llm/api';
import type { SessionEntry, SessionEvent, SessionLogPort } from './log-api.ts';
import { displayContent } from './projection.ts';
import type { RecordOwner } from './shared/display-record.ts';
import { RecordLog, entryId, type RecordAddress } from './record-log.ts';

export interface LogIndex {
  records: Map<string, Map<string, RecordAddress>>;
  messages: Map<string, RecordAddress>;
}

/** Session semantics layered over the generic durable record log. */
export class SessionLog extends RecordLog<SessionEvent> implements SessionLogPort {
  readonly index: LogIndex = { records: new Map(), messages: new Map() };

  constructor(
    file: string,
    sessionId: string,
    createdAt = new Date().toISOString(),
    changed?: (entry: SessionEntry) => void,
    readOnly = false,
    writeFailed?: (error: unknown) => void,
  ) {
    super(file, sessionId, changed, readOnly, writeFailed);
    this.open(createdAt);
  }

  protected advancesBranch(entry: SessionEntry) {
    return advancesBranch(entry);
  }

  protected validateRecord(entry: SessionEntry) {
    validateEvent(entry);
  }

  protected recordAdded(entry: SessionEntry, address: RecordAddress) {
    if (entry.type === 'message') this.index.messages.set(entry.id, address);
    if (entry.type === 'plugin-record') {
      const key = entry.owner.instanceId;
      const addresses = this.index.records.get(key) ?? new Map();
      addresses.set(entry.key ?? entry.id, address);
      this.index.records.set(key, addresses);
    }
  }

  entry(id: string) {
    return structuredClone(this.byId.get(id));
  }

  latest(owner: RecordOwner, key: string) {
    const address = this.index.records.get(owner.instanceId)?.get(key);
    if (!address) return;
    const entry = this.entry(address.id);
    if (entry?.type === 'plugin-record' && entry.owner.pluginId === owner.pluginId) return entry;
  }
}

function validateEvent(event: SessionEvent) {
  if (event.displays !== undefined && !Array.isArray(event.displays))
    throw new Error('Invalid record presentations');
  for (const display of event.displays ?? []) {
    if (!display || typeof display !== 'object') throw new Error('Invalid record presentation');
    const { owner } = display;
    if (
      !owner ||
      typeof owner.pluginId !== 'string' ||
      !pluginIdPattern.test(owner.pluginId) ||
      typeof owner.instanceId !== 'string' ||
      !ownsRecord(owner.pluginId, owner.instanceId) ||
      (display.id !== undefined && (typeof display.id !== 'string' || !display.id.trim())) ||
      typeof display.kind !== 'string' ||
      !display.kind.trim() ||
      typeof display.title !== 'string' ||
      !display.title.trim() ||
      display.title.length > 140 ||
      (display.source !== undefined &&
        (!Array.isArray(display.source) || !display.source.length || Object.hasOwn(display, 'content')))
    )
      throw new Error('Invalid record presentation');
    displayContent(event, display);
  }
  switch (event.type) {
    case 'message':
      validateNativeMessage(event.message);
      if (event.selection) {
        const { model, thinkingLevel } = event.selection;
        if (
          event.message.role !== 'user' ||
          typeof model?.provider !== 'string' ||
          typeof model.id !== 'string' ||
          (thinkingLevel !== undefined && !isThinkingLevel(thinkingLevel))
        )
          throw new Error('Invalid user model selection');
      }
      return;
    case 'plugin-record': {
      const { owner } = event;
      if (
        !owner ||
        typeof owner.pluginId !== 'string' ||
        typeof owner.instanceId !== 'string' ||
        !pluginIdPattern.test(owner.pluginId) ||
        !ownsRecord(owner.pluginId, owner.instanceId)
      )
        throw new Error('Invalid plugin record');
      if (event.scope !== undefined && (event.scope !== 'session' || event.displays?.length))
        throw new Error('Invalid plugin record scope');
      if (
        event.attachments !== undefined &&
        (!Array.isArray(event.attachments) ||
          event.attachments.some((id) => typeof id !== 'string' || !entryId.test(id)))
      )
        throw new Error('Invalid record attachment references');
      if (event.key !== undefined && (typeof event.key !== 'string' || !event.key))
        throw new Error('Invalid plugin record key');
      return;
    }
    case 'branch':
      return;
    default:
      throw new Error('Unknown session event');
  }
}

function ownsRecord(pluginId: string, instanceId: string) {
  if (instanceId === pluginId) return true;
  const slash = instanceId.indexOf('/');
  return slash > 0 && isScopeAddress(instanceId.slice(0, slash)) && instanceId.slice(slash + 1) === pluginId;
}

export function advancesBranch(entry: SessionEvent) {
  return entry.type !== 'plugin-record' || entry.scope !== 'session';
}
