export const downloadRoute = '/api/sessions/:id/attachments/:attachment';
export function attachmentUrl(sessionId: string, id: string) {
  return '/sessions/' + encodeURIComponent(sessionId) + '/attachments/' + encodeURIComponent(id);
}
