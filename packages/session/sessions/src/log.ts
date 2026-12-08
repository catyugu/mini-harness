import { DomainError } from '@mini-harness/platform/errors';
import { SessionHistory, isHistoryNode } from './history.ts';
import type { LogRecord, SessionCommit, SessionEntry, SessionLogPort } from './log-api.ts';
import type { SessionPersistence, SessionRecord, SessionWriter } from './persistence.ts';

export class SessionLog extends SessionHistory implements SessionLogPort {
  private readonly writer: SessionWriter;
  private closed = false;

  constructor(
    session: SessionRecord,
    persistence: SessionPersistence,
    private readonly changed: (commit: SessionCommit) => void,
    private readonly writeFailed: (error: unknown) => void,
    private readonly displayGroup: (record: LogRecord) => string | undefined,
  ) {
    super(session.id);
    this.writer = persistence.openWriter(session, (entries) => this.loadEntries(entries));
  }

  append(event: LogRecord): SessionEntry;
  append(event: LogRecord, expectedLeafId: string | null): SessionEntry;
  append(event: LogRecord, expectedLeafId: string | null = this.leafId) {
    if (event.type === 'branch-selection')
      throw new DomainError('invalid_input', 'Use select to change branches');
    this.assertLeaf(expectedLeafId);
    return this.persist(event, this.leafId);
  }

  appendAt(event: LogRecord, parentId: string | null, expectedLeafId: string | null) {
    if (!isHistoryNode(event)) throw new DomainError('invalid_input', 'Expected a history record');
    this.assertLeaf(expectedLeafId);
    return this.persist(event, parentId);
  }

  select(leafId: string | null, expectedLeafId: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    this.assertLeaf(expectedLeafId);
    if (leafId !== this.leafId) this.persist({ type: 'branch-selection' }, leafId);
  }

  private persist(event: LogRecord, parentId: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    const displayGroup =
      event.displays?.length && event.displayGroup === undefined ? this.displayGroup(event) : undefined;
    const entry = this.prepare(
      displayGroup === undefined ? event : { ...event, displayGroup },
      parentId,
    );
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
    this.writer.close();
  }
}
