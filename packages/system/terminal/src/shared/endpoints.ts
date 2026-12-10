import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { shellIds } from './dialects.ts';
export const terminalEndpoints = {
  dialects: endpoint({
    method: 'GET',
    path: '/api/shell/dialects',
    input: Type.Object({}),
    output: Type.Array(
      Type.Object({
        id: Type.Enum(shellIds),
        title: Type.String(),
        executable: Type.Optional(Type.String()),
      }),
    ),
  }),
};
