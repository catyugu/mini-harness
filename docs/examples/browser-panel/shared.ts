import { endpoint, Type } from 'mini-harness/endpoint';
import { publicConfigSchema } from 'mini-harness/config-schema';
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
