import { Check } from 'typebox/value';
import { LiveRecordSchema } from '@mini-harness/conversation-stream/shared';
import { validateRecordPresentation } from '@mini-harness/session-record-view';
import type { LiveRecord, RecordOwner } from '@mini-harness/record-presentation';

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
