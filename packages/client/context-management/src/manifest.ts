export const metadata = {
  clientRoutes: [
    ['POST', '/api/sessions/:id/compact'],
    ['GET', '/api/sessions/:id/context'],
    ['PUT', '/api/sessions/:id/context'],
  ],
};

export function apply() {}
