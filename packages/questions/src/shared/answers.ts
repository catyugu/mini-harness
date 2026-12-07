import type { Answer, Question } from './api.ts';

export function validAnswer(question: Question, answer: Answer) {
  if ('skipped' in answer) return true;
  const { selection, text } = answer;
  if (new Set(selection).size !== selection.length) return false;
  if (selection.some((index) => !Number.isInteger(index) || index < 0 || index >= question.options.length))
    return false;
  const custom = Boolean(text.trim());
  if (question.selection === 'single') return custom ? selection.length === 0 : selection.length === 1;
  return custom || selection.length > 0;
}
