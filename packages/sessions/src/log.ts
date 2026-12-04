import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/plugin-api/selection';
import { RequestMessages, validateNativeMessage, type NativeToolMessage } from '@mini-harness/llm/api';
import type { SessionContext, SessionEntry, SessionEvent, SessionLogPort } from './log-api.ts';
import {
  applyReplacements,
  displayContent,
  newContext,
  projectContextEntry,
  projectMessage,
} from './projection.ts';
import type { RecordOwner } from './shared/display-record.ts';
import { applyContentDelta, contentDelta } from './content-delta.ts';
import { RecordLog, entryId, type RecordAddress } from './record-log.ts';

export interface LogIndex {
  records: Map<string, Map<string, RecordAddress>>;
  messages: Map<string, RecordAddress>;
}

/** Session semantics layered over the generic durable record log. */
export class SessionLog extends RecordLog<SessionEvent> implements SessionLogPort {
  readonly index: LogIndex = { records: new Map(), messages: new Map() };
  private cachedContext?: SessionContext;

  constructor(
    file: string,
    sessionId: string,
    createdAt = new Date().toISOString(),
    changed?: (entry: SessionEntry, log: SessionLog) => void,
    readOnly = false,
    writeFailed?: (error: unknown) => void,
  ) {
    super(file, sessionId, (entry) => changed?.(entry, this), readOnly, writeFailed);
    this.open(createdAt);
  }

  protected advancesBranch(entry: SessionEntry) {
    return advancesBranch(entry);
  }

  protected validateRecord(entry: SessionEntry) {
    validateEvent(entry);
    if (entry.type === 'tool-accepted') {
      const raw = this.byId.get(entry.executionId);
      if (raw?.type !== 'tool-execution') throw new Error('Tool acceptance references a missing execution');
      const content = JSON.parse(applyContentDelta(JSON.stringify(raw.result.content), entry.contentDelta));
      validateNativeMessage({ ...raw.result, content });
      if (
        entry.parentId !== raw.parentId &&
        !this.branchEntries(entry.parentId).some((item) => item.id === raw.parentId)
      )
        throw new Error('Tool acceptance does not belong to the execution branch');
    }
    if (entry.type === 'context-replace') {
      const state = this.context(entry.parentId);
      applyReplacements(state, entry.replacements, entry.id);
      const checker = new RequestMessages();
      checker.append(state.contextMessages);
      checker.complete();
    }
  }

  protected recordAdded(entry: SessionEntry, address: RecordAddress) {
    if (entry.type === 'message') this.index.messages.set(entry.id, address);
    if (entry.type === 'plugin-record') {
      const key = entry.owner.instanceId;
      const addresses = this.index.records.get(key) ?? new Map();
      addresses.set(entry.key ?? entry.id, address);
      this.index.records.set(key, addresses);
    }
    if (advancesBranch(entry)) {
      if (this.cachedContext?.leafId === entry.parentId)
        projectContextEntry(this.cachedContext, entry, projectMessage(entry, this.execution));
      else this.cachedContext = undefined;
    }
  }

  private execution = (id: string) => {
    const raw = this.byId.get(id);
    return raw?.type === 'tool-execution' ? raw.result : undefined;
  };

  originalMessage(id: string, raw = false) {
    const entry = this.byId.get(id);
    if (!entry) return;
    return structuredClone(
      raw && entry.type === 'tool-accepted'
        ? this.execution(entry.executionId)
        : projectMessage(entry, this.execution),
    );
  }

  private contextAt(leafId = this.leafId) {
    if (this.cachedContext?.leafId === leafId) return this.cachedContext;
    const state = newContext();
    for (const entry of this.branchEntries(leafId))
      projectContextEntry(state, entry, projectMessage(entry, this.execution));
    if (leafId === this.leafId) this.cachedContext = state;
    return state;
  }

  context(leafId?: string | null) {
    return structuredClone(this.contextAt(leafId));
  }

  acceptToolResult(executionId: string, content: NativeToolMessage['content']) {
    const raw = this.byId.get(executionId);
    if (raw?.type !== 'tool-execution') throw new Error('Tool acceptance references a missing execution');
    return this.append({
      type: 'tool-accepted',
      executionId,
      contentDelta: contentDelta(JSON.stringify(raw.result.content), JSON.stringify(content)),
    });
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
    case 'tool-execution':
      validateNativeMessage(event.result);
      if (event.result.role !== 'toolResult' || event.result.state !== 'finished')
        throw new Error('Invalid completed tool execution');
      return;
    case 'tool-accepted':
      if (!entryId.test(event.executionId)) throw new Error('Invalid tool execution reference');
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
    case 'context-replace':
      if (!Array.isArray(event.replacements) || !event.replacements.length)
        throw new Error('Invalid context replacement');
      return;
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
  return !((entry.type === 'plugin-record' && entry.scope === 'session') || entry.type === 'tool-execution');
}
