import { endpoint, Type } from '@mini-harness/transport/shared';

export const patchSettings = endpoint({
  method: 'PATCH',
  path: '/api/settings',
  input: Type.Object({ patches: Type.Array(Type.Unknown()) }),
  output: Type.Object({}),
});
