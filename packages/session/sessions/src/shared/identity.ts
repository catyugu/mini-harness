export type SessionOrigin = {
  readonly sessionId: string;
  readonly entryId: string | null;
};

export type SessionRecord = {
  id: string;
  workspaceId: string | null;
  readonly ownerId: string | null;
  readonly origin: SessionOrigin | null;
  title: string;
  titleSource: 'auto' | 'manual';
  createdAt: string;
};

export type SessionSearchResult = {
  id: string;
  field: 'title' | 'message';
  snippet: string;
  match: [start: number, end: number];
};
