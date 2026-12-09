export const workspaceRoute = (id: string, resource = '') =>
  '/workspaces/' + encodeURIComponent(id) + resource;

export interface WorkspaceView {
  workspaceId: string;
  sessionId?: string;
}

export function fileRoute(scope: WorkspaceView, route: string, query: Record<string, string> = {}) {
  const params = new URLSearchParams(query);
  if (scope.sessionId) params.set('sessionId', scope.sessionId);
  return workspaceRoute(scope.workspaceId, route) + '?' + params;
}
