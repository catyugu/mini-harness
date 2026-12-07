export interface SessionOrigin {
  readonly sessionId: string;
  readonly entryId: string | null;
}

export interface SessionRecord {
  id: string;
  workspaceId: string | null;
  readonly ownerId: string | null;
  readonly origin: SessionOrigin | null;
  title: string;
  titleSource: 'auto' | 'manual';
  createdAt: string;
}

export interface SessionSearchResult {
  id: string;
  field: 'title' | 'message';
  snippet: string;
  match: [start: number, end: number];
}
