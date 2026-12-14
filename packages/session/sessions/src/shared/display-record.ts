import type { LocalizedText } from '@mini-harness/platform/presentation';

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

export interface SessionDisplayRecord {
  type: 'record';
  id: string;
  plugin: string;
  instanceId: string;
  kind: string;
  title: string;
  content?: unknown;
}

export interface LiveRecord extends SessionDisplayRecord {
  activity?: LocalizedText;
  streams?: Readonly<Record<string, string>>;
}

/** Producer-facing live publication; the session owns the stream state and wire protocol. */
export interface RecordPublisher {
  readonly owner: Readonly<RecordOwner>;
  readonly live: readonly LiveRecord[];
  set(record: Omit<LiveRecord, 'streams' | 'type' | 'plugin' | 'instanceId'>): void;
  present(event: object, display: RecordDisplay): RecordPresentation;
  append(id: string, channel: string, text: string): void;
  remove(id: string): void;
}
