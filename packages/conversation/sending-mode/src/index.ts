import { Type } from 'typebox';
import { defaultMessageMode, messageModes } from '@mini-harness/conversation/stream';
import { publicConfigSchema } from '@mini-harness/platform/config';

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    { messageMode: Type.Enum(messageModes, { default: defaultMessageMode }) },
    { additionalProperties: false },
  ),
);
