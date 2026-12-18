import type { LocalizedText } from '@mini-harness/localized-text';
import type { DisplayRecordSchema, LiveRecordSchema } from './shared.ts';
import type { Static } from 'typebox';

export interface RecordOwner {
  pluginId: string;
  instanceId: string;
}

export type RecordDisplay = {
  kind: string;
  title: string;
  id?: string;
} & ({ content?: unknown; source?: never } | { source: readonly (string | number)[]; content?: never });

export type RecordPresentation = RecordDisplay & { owner: RecordOwner };

export type SessionDisplayRecord = Static<typeof DisplayRecordSchema>;
type WireRecord = Static<typeof LiveRecordSchema>;
export type LiveRecord = Omit<WireRecord, 'activity' | 'streams'> & {
  activity?: LocalizedText;
  streams?: Readonly<NonNullable<WireRecord['streams']>>;
};

/** Producer-facing live publication; the session owns the stream state and wire protocol. */
export interface RecordPublisher {
  readonly owner: Readonly<RecordOwner>;
  readonly live: readonly LiveRecord[];
  set(record: Omit<LiveRecord, 'streams' | 'type' | 'plugin' | 'instanceId'>): void;
  /** Settle an owned live ID, or omit the ID for a new durable display. */
  present(display: RecordDisplay): void;
  append(id: string, channel: string, text: string): void;
  remove(id: string): void;
}
