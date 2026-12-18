import type { Context } from '@mini-harness/cordis';
import { entryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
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
  const { owner, id, kind, title, source } = display;
  if (
    !ownsRecord(owner?.pluginId, owner?.instanceId) ||
    (id !== undefined && typeof id !== 'string') ||
    typeof kind !== 'string' ||
    typeof title !== 'string' ||
    !hasDisplayText(id, kind, title) ||
    (source !== undefined && (!Array.isArray(source) || !source.length || Object.hasOwn(display, 'content')))
  )
    throw new Error('Invalid record presentation');
  displayContent(event, display);
}

function hasDisplayText(id: string | undefined, kind: string, title: string) {
  return id?.trim() !== '' && kind.trim() !== '' && title.trim() !== '' && title.length <= 140;
}

function ownsRecord(pluginId: unknown, instanceId: unknown) {
  if (typeof pluginId !== 'string' || !pluginIdPattern.test(pluginId) || typeof instanceId !== 'string')
    return false;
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
  const { pluginId, instanceId } = owner;
  const record: unknown = JSON.parse(
    JSON.stringify({
      type: 'record',
      id,
      kind,
      title,
      content,
      activity,
      plugin: pluginId,
      instanceId,
    }),
  );
  if (!Check(LiveRecordSchema, record)) throw new Error('Invalid display record');
  if (!ownsRecord(pluginId, instanceId) || !hasDisplayText(record.id, record.kind, record.title))
    throw new Error('Invalid record presentation');
  return record;
}

/** Resolve the producing Fiber independently of the display payload. */
export function recordOwner(context: Context): RecordOwner {
  const entry = entryFiber(context);
  if (!entry) {
    const id = 'fiber-' + context.fiber.uid;
    return { pluginId: id, instanceId: id };
  }
  const { id, scope } = entryAddress(entry);
  return { pluginId: id, instanceId: scope ? scope + '/' + id : id };
}
