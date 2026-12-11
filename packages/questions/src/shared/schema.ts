import { Type, type Static } from 'typebox';
import { Check } from 'typebox/value';
import { maxCustomLength } from './questions.ts';

const strict = { additionalProperties: false };
const index = Type.Integer({ minimum: 0 });
const option = Type.Object(
  {
    label: Type.String({
      minLength: 1,
      maxLength: 300,
      description:
        'Write the option label in the language explicitly requested by the user, or the language of their current conversation.',
    }),
    description: Type.Optional(
      Type.String({
        maxLength: 1000,
        description: 'Explain the option in the same language as the question and its label.',
      }),
    ),
  },
  strict,
);
export const question = Type.Object(
  {
    text: Type.String({
      minLength: 1,
      maxLength: 2000,
      description:
        'Ask the question in the language explicitly requested by the user, or the language of their current conversation. Do not infer a language from tool identifiers.',
    }),
    selection: Type.Union([Type.Literal('single'), Type.Literal('multiple')]),
    options: Type.Array(option, { minItems: 1, maxItems: 12 }),
    recommended: Type.Array(index, {
      minItems: 1,
      maxItems: 12,
      uniqueItems: true,
      description: 'Zero-based option indices. Provide exactly one index for single selection.',
    }),
  },
  strict,
);
export const parameters = Type.Object(
  { questions: Type.Array(question, { minItems: 1, maxItems: 12 }) },
  strict,
);

const selection = Type.Object(
  {
    options: Type.Array(index, { maxItems: 12, uniqueItems: true }),
    custom: Type.Optional(Type.String({ maxLength: maxCustomLength })),
  },
  strict,
);
export const answers = Type.Array(Type.Union([Type.Null(), selection]), { maxItems: 12 });

export type Question = Static<typeof question>;
/** Null means the user explicitly skipped this question. */
export type Answer = Static<typeof answers>[number];

export function validQuestion({ text, selection, recommended, options }: Question) {
  return (
    text.trim().length > 0 &&
    options.every(({ label }) => label.trim()) &&
    (selection !== 'single' || recommended.length === 1) &&
    recommended.every((index) => index < options.length)
  );
}

export function readQuestions(input: unknown) {
  if (Check(parameters, input) && input.questions.every(validQuestion)) return input.questions;
}

export function readAnswers(questions: Question[], input: unknown) {
  if (!Check(answers, input) || input.length !== questions.length) return;
  const normalized: Answer[] = [];
  for (const [index, answer] of input.entries()) {
    if (!answer) {
      normalized.push(null);
      continue;
    }
    const { options } = answer;
    const custom = answer.custom?.trim() || undefined;
    const count = options.length + Number(custom !== undefined);
    const question = questions[index];
    if (!question || !count || (question.selection === 'single' && count !== 1)) return;
    if (options.some((index) => index >= question.options.length)) return;
    normalized.push(custom === undefined ? { options } : { options, custom });
  }
  return normalized;
}
