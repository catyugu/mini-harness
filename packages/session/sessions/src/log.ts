import { DomainError } from '@mini-harness/platform/errors';
import { SessionHistory, advancesBranch } from './history.ts';
import type { LogRecord, SessionCommit, SessionLogPort } from './log-api.ts';
import type { SessionPersistence, SessionRecord, SessionWriter } from './persistence.ts';

export class SessionLog extends SessionHistory implements SessionLogPort {
  readonly sessionId: string;
  private readonly writer: SessionWriter;
  private closed = false;

  constructor(
    session: SessionRecord,
    persistence: SessionPersistence,
    private readonly changed: (commit: SessionCommit) => void,
    private readonly writeFailed: (error: unknown) => void,
  ) {
    super();
    this.sessionId = session.id;
    this.writer = persistence.openWriter(session, (entries) => this.loadEntries(entries));
  }

  append(event: LogRecord, expectedLeafId?: string | null) {
    return this.persist(event, this.leafId, expectedLeafId);
  }

  fork(event: LogRecord, parentId: string | null, expectedLeafId: string | null) {
    if (!advancesBranch(event)) throw new Error('Cannot fork with a session-scoped record');
    return this.persist(event, parentId, expectedLeafId);
  }

  private persist(event: LogRecord, parentId: string | null, expectedLeafId?: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    const entry = this.prepare(event, parentId, expectedLeafId);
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
