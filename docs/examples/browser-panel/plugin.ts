import { defineConfig } from 'mini-harness/configuration';

export default defineConfig({
  type: 'object',
  properties: {
    replaceComposer: {
      type: 'boolean',
      default: false,
    },
  },
  additionalProperties: false,
});
