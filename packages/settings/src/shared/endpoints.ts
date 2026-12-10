import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { BrowserProfileSchema } from '@mini-harness/transport/client-bootstrap';
export const patchSettings = endpoint({
  method: 'PATCH',
  path: '/api/settings',
  input: Type.Object({ patches: Type.Array(Type.Unknown()) }),
  output: BrowserProfileSchema,
});
