import { DomainError } from '@mini-harness/platform/errors';
import { SessionHistory, isHistoryNode } from './history.ts';
import type { LogRecord, SessionCommit, SessionLogPort, SessionWrite, SessionResource } from './log-api.ts';
import type { SessionPersistence, SessionSnapshot, SessionWriter } from './persistence.ts';

export class SessionLog extends SessionHistory implements SessionLogPort {
  private readonly writer: SessionWriter;
  private closed = false;

  constructor(
    session: SessionSnapshot,
    persistence: SessionPersistence,
    private readonly changed: (commit: SessionCommit) => void,
    private readonly writeFailed: (error: unknown) => void,
    private readonly displayGroup: (record: LogRecord) => string | undefined,
    private readonly retain: (keys: readonly string[], refs?: readonly SessionResource[]) => void,
  ) {
    super(session.record.id);
    this.writer = persistence.openWriter(session, (entries) => this.loadEntries(entries));
  }

  append(event: SessionWrite, expectedLeafId?: string | null) {
    if (event.type === 'branch-selection')
      throw new DomainError('invalid_input', 'Use select to change branches');
    return this.persist(event, this.leafId, expectedLeafId);
  }

  appendAt(event: SessionWrite, parentId: string | null, expectedLeafId: string | null) {
    if (!isHistoryNode(event)) throw new DomainError('invalid_input', 'Expected a history record');
    return this.persist(event, parentId, expectedLeafId);
  }

  select(leafId: string | null, expectedLeafId: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    this.assertLeaf(expectedLeafId);
    if (leafId !== this.leafId) this.persist({ type: 'branch-selection' }, leafId, expectedLeafId);
  }

  private persist(
    { resources, ...event }: SessionWrite,
    parentId: string | null,
    expectedLeafId?: string | null,
  ) {
    if (this.closed) throw new Error('Session log is closed');
    const displayGroup =
      event.displays?.length && event.displayGroup === undefined ? this.displayGroup(event) : undefined;
    const entry = this.prepare(
      displayGroup === undefined ? event : { ...event, displayGroup },
      parentId,
      expectedLeafId,
    );
    if (entry.type === 'plugin-record' && entry.attachments?.length)
      this.retain(entry.attachments, resources);
    try {
      this.writer.append(entry);
    } catch (error) {
      try {
        this.close();
      } finally {
        this.writeFailed(error);
      }
      throw new DomainError('unavailable', 'Could not write conversation log. See session diagnostics.', {
        cause: error,
      });
    }
    const previousLeafId = this.leafId;
    this.remember(entry);
    this.changed({ entry, previousLeafId, leafId: this.leafId });
    return entry;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.writer[Symbol.dispose]();
  }
}
