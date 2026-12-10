import { endpoint, Type } from '@mini-harness/transport/endpoint';
const mode = Type.Enum(['normal', 'readOnly', 'inheritedReadOnly']);
export const permissionEndpoints = {
  read: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/permissions',
    input: Type.Object({ id: Type.String() }),
    output: mode,
  }),
  write: endpoint({
    method: 'PATCH',
    path: '/api/sessions/:id/permissions',
    input: Type.Object({ id: Type.String(), mode: Type.Enum(['normal', 'readOnly']) }),
    output: mode,
  }),
};
