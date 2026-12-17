import { endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';
import { publicConfigSchema } from '@catyugu/mini-harness/plugin-config';
export const ConfigSchema = publicConfigSchema(
  Type.Object({ replaceComposer: Type.Boolean({ default: false }) }, { additionalProperties: false }),
);
export const statusEndpoint = (id: string) =>
  endpoint({
    method: 'GET',
    path: '/api/extensions/' + id + '/status',
    input: Type.Object({}),
    output: Type.Object({ replaceComposer: Type.Boolean() }),
  });
