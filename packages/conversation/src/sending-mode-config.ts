import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { defaultMessageMode, messageModes } from '@mini-harness/conversation-execution/stream';
import { Type } from 'typebox';

export default defineConfig(
  Type.Object(
    {
      messageMode: Type.Union(
        messageModes.map((mode) => Type.Literal(mode)),
        { default: defaultMessageMode },
      ),
    },
    { additionalProperties: false },
  ),
);
