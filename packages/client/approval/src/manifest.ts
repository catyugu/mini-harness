export const metadata = {
  clientRoutes: [
    ['GET', '/api/approvals'],
    ['POST', '/api/approvals'],
    ['GET', '/api/sessions/:id/approval-mode'],
    ['PATCH', '/api/sessions/:id/approval-mode'],
  ],
};

export function apply() {}
