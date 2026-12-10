export const metadata = {
  clientRoutes: [
    ['GET', '/api/sessions/:id/background'],
    ['GET', '/api/sessions/:id/background/:work/output'],
    ['DELETE', '/api/sessions/:id/background/:work'],
  ],
};

export function apply() {}
