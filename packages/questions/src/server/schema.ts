import { Type } from 'typebox';

const selection = Type.Union([Type.Literal('single'), Type.Literal('multiple')]);
const text = Type.String({ pattern: '\\S' });
const question = Type.Object(
  {
    id: text,
    text,
    selection,
    options: Type.Array(
      Type.Object(
        {
          label: text,
          description: Type.Optional(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

export const questionsSchema = Type.Array(question, { minItems: 1 });
export const modes = Type.Union([Type.Literal('blocking'), Type.Literal('non_blocking')]);
export const maxTimeout = 2_147_483_647 / 1000;
export const timeoutSchema = Type.Number({ minimum: 0.001, maximum: maxTimeout });

export const answersSchema = Type.Array(
  Type.Union([
    Type.Object(
      {
        questionId: text,
        selection: Type.Array(Type.Integer({ minimum: 0 })),
        text: Type.String(),
      },
      { additionalProperties: false },
    ),
    Type.Object({ questionId: text, skipped: Type.Literal(true) }, { additionalProperties: false }),
  ]),
);
