import { endpoint } from '@mini-harness/transport/shared';
import { Type } from 'typebox';

export const patchSettings = endpoint({
  method: 'PATCH',
  path: '/api/settings',
  input: Type.Object({ patches: Type.Array(Type.Unknown()) }),
  output: Type.Object({}),
});
