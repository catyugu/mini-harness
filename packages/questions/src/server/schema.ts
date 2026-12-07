import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { type Answer, maxCustomLength } from '../shared/questions.ts';

const index = Type.Integer({ minimum: 0 });
export const parameters = Type.Object(
  {
    questions: Type.Array(
      Type.Object(
        {
          text: Type.String({ minLength: 1, maxLength: 2000 }),
          selection: Type.Union([Type.Literal('single'), Type.Literal('multiple')]),
          options: Type.Array(
            Type.Object(
              {
                label: Type.String({ minLength: 1, maxLength: 300 }),
                description: Type.Optional(Type.String({ maxLength: 1000 })),
              },
              { additionalProperties: false },
            ),
            { minItems: 1, maxItems: 12 },
          ),
          recommended: Type.Array(index, {
            minItems: 1,
            maxItems: 12,
            uniqueItems: true,
            description: 'Zero-based option indices. Provide exactly one index for single selection.',
          }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 12 },
    ),
  },
  { additionalProperties: false },
);

const answerSchema = Type.Array(
  Type.Union([
    Type.Null(),
    Type.Object(
      {
        options: Type.Array(index, { maxItems: 12, uniqueItems: true }),
        custom: Type.Optional(Type.String({ maxLength: maxCustomLength })),
      },
      { additionalProperties: false },
    ),
  ]),
  { maxItems: 12 },
);

export function readQuestions(input: unknown) {
  if (!Check(parameters, input)) return;
  if (
    input.questions.some(
      ({ text, selection, recommended, options }) =>
        !text.trim() ||
        options.some(({ label }) => !label.trim()) ||
        (selection === 'single' && recommended.length !== 1) ||
        recommended.some((index) => index >= options.length),
    )
  )
    return;
  return input.questions;
}

export function readAnswers(
  questions: NonNullable<ReturnType<typeof readQuestions>>,
  input: unknown,
): Answer[] | undefined {
  if (!Check(answerSchema, input) || input.length !== questions.length) return;
  const normalized = input.map(
    (answer) => answer && { options: answer.options, custom: answer.custom?.trim() || undefined },
  );
  for (const [index, answer] of normalized.entries()) {
    if (!answer) continue;
    const question = questions[index];
    const count = answer.options.length + Number(answer.custom !== undefined);
    if (
      !count ||
      (question.selection === 'single' && count !== 1) ||
      answer.options.some((index) => index >= question.options.length)
    )
      return;
  }
  return normalized;
}
