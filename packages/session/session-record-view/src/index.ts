import { Check } from 'typebox/value';
import { LiveRecordSchema } from '@mini-harness/record-presentation/shared';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/cordis-include/profile';
import type {
  LiveRecord,
  RecordOwner,
  RecordPresentation,
  SessionDisplayRecord,
} from '@mini-harness/record-presentation';
import type { SessionEntry } from '@mini-harness/session-log';

/** Select content explicitly from the event, without interpreting its business meaning. */
export function displayContent(event: object, display: RecordPresentation): unknown {
  if (!display.source) return display.content;
  let value: unknown = event;
  for (const key of display.source) {
    if (
      (typeof key !== 'string' && (typeof key !== 'number' || !Number.isSafeInteger(key) || key < 0)) ||
      !value ||
      typeof value !== 'object' ||
      !Object.hasOwn(value, key)
    )
      throw new Error('Invalid record display source');
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

export function validateRecordPresentation(event: object, display: RecordPresentation) {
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

function ownsRecord(pluginId: string, instanceId: string) {
  if (instanceId === pluginId) return true;
  const slash = instanceId.indexOf('/');
  return slash > 0 && isScopeAddress(instanceId.slice(0, slash)) && instanceId.slice(slash + 1) === pluginId;
}

export function displayRecords(entry: SessionEntry): SessionDisplayRecord[] {
  return (entry.displays ?? []).map((display, index, all) => ({
    type: 'record',
    id: display.id ?? (all.length === 1 ? entry.id : entry.id + ':' + index),
    plugin: display.owner.pluginId,
    instanceId: display.owner.instanceId,
    kind: display.kind,
    title: display.title,
    content: displayContent(entry, display),
  }));
}

export function ownedRecord(
  owner: RecordOwner,
  draft: Omit<LiveRecord, 'type' | 'plugin' | 'instanceId' | 'streams'>,
): LiveRecord {
  const { id, kind, title, content, activity } = draft;
  const record = JSON.parse(
    JSON.stringify({
      type: 'record',
      id,
      kind,
      title,
      content,
      activity,
      plugin: owner.pluginId,
      instanceId: owner.instanceId,
    }),
  ) as LiveRecord;
  if (!Check(LiveRecordSchema, record)) throw new Error('Invalid display record');
  validateRecordPresentation({}, { ...record, owner });
  return record;
}
