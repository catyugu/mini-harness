import { Type, type Static } from 'typebox';
import { Check } from 'typebox/value';
import { maxCustomLength } from './questions.ts';

const strict = { additionalProperties: false };
const index = Type.Integer({ minimum: 0 });
const option = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 300 }),
    description: Type.Optional(Type.String({ maxLength: 1000 })),
  },
  strict,
);
const question = Type.Object(
  {
    text: Type.String({ minLength: 1, maxLength: 2000 }),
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
const answers = Type.Array(Type.Union([Type.Null(), selection]), { maxItems: 12 });

const outcome = Type.Union([
  Type.Object({ status: Type.Literal('pending') }, strict),
  Type.Object({ status: Type.Literal('answered'), reply: Type.String() }, strict),
]);

export type QuestionOutcome = Static<typeof outcome>;
export type Question = Static<typeof question>;
/** Null means the user explicitly skipped this question. */
export type Answer = Static<typeof answers>[number];

export function readOutcome(text: string): QuestionOutcome {
  const value: unknown = JSON.parse(text);
  if (!Check(outcome, value)) throw new Error('Invalid question outcome');
  return value;
}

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
    if (!count || (question.selection === 'single' && count !== 1)) return;
    if (options.some((index) => index >= question.options.length)) return;
    normalized.push({ options, custom });
  }
  return normalized;
}
