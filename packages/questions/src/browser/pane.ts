import type { Context } from 'mini-harness/cordis';
import { fromMarkup, required } from '@mini-harness/ui-primitives/primitives';
import { type QuestionBatch, callKey, maxCustomLength } from '../shared/questions.ts';
import type { Answer } from '../shared/schema.ts';

export const questionStatus: Record<QuestionBatch['state'], string> = {
  waiting: 'Awaiting an answer',
  pending: 'Pending',
  queued: 'Answer queued',
  answered: 'Answered',
  closed: 'Closed',
};

export interface Draft {
  page: number;
  answers: (Answer | undefined)[];
  open: boolean;
}

export function createPane(
  ctx: Context,
  batch: QuestionBatch,
  draft: Draft,
  submit: (answers: Answer[]) => Promise<void>,
) {
  const { miniPrimitives: ui } = ctx;
  const { questions } = batch;
  const title = fromMarkup(
    '<span class="ui-row ui-fill"><strong class="ui-fill"></strong><span class="ui-meta ui-fixed" role="timer" hidden></span></span>',
  );
  const heading = required(title.querySelector('strong'));
  const countdown = required(title.querySelector<HTMLElement>('[role=timer]'));
  const body = fromMarkup(`<div class="ui-stack">
    <span class="ui-meta" role="status" hidden></span>
    <fieldset class="question-page ui-stack"></fieldset>
    <footer class="question-footer ui-row ui-wrap">
      <div class="ui-row ui-wrap">
        <div class="question-navigation ui-row"><span class="ui-meta"></span></div>
      </div>
      <div class="ui-actions"></div>
    </footer>
  </div>`);
  const status = required(body.querySelector<HTMLElement>('[role=status]'));
  const page = required(body.querySelector('fieldset'));
  const footer = required(body.querySelector<HTMLElement>('.question-footer'));
  const nav = required(footer.querySelector<HTMLElement>('.question-navigation'));
  const position = required(nav.firstElementChild);
  const actions = required(footer.querySelector<HTMLElement>('.ui-actions'));
  const pane = ui.disclosurePane(title, body);
  pane.open = draft.open;
  pane.ontoggle = () => (draft.open = pane.open);

  const previous = ui.iconButton('Previous question', { path: 'm15 5-7 7 7 7' });
  const next = ui.iconButton('Next question', 'chevron');
  nav.prepend(previous);
  nav.append(next);
  nav.hidden = questions.length === 1;
  previous.onclick = () => showPage(draft.page - 1);
  next.onclick = () => showPage(draft.page + 1);

  const skip = ui.button('Skip question', 'quiet');
  required(nav.parentElement).append(skip);
  const recommended = ui.button('Use recommended');
  const skipAll = ui.button('Skip all', 'quiet');
  const send = ui.button('Submit', 'primary');
  actions.append(skipAll, recommended, send);
  const error = ui.status('', 'alert');
  error.classList.add('form-error');
  footer.before(error);

  let deadline = 0;
  let blocked = false;
  let sending = false;
  function renderActions() {
    recommended.disabled = skipAll.disabled = send.disabled = sending || blocked;
    send.disabled ||= draft.answers.includes(undefined);
  }

  async function answer(answers: Answer[]) {
    sending = true;
    error.textContent = '';
    renderActions();
    try {
      await submit(answers);
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
    } finally {
      sending = false;
      renderActions();
    }
  }

  recommended.onclick = () => void answer(questions.map(({ recommended }) => ({ options: recommended })));
  skipAll.onclick = () => void answer(questions.map(() => null));
  send.onclick = () => {
    if (draft.answers.every((value) => value !== undefined)) void answer(draft.answers);
  };

  function showPage(index: number) {
    draft.page = index;
    previous.disabled = index === 0;
    next.disabled = index === questions.length - 1;
    position.textContent = index + 1 + ' of ' + questions.length;

    const { text, selection, options, recommended } = questions[index];
    const single = selection === 'single';
    const value = draft.answers[index];
    const legend = document.createElement('legend');
    legend.textContent = text;
    const hint = fromMarkup('<span class="ui-meta"></span>');
    hint.textContent = value === null ? 'Skipped' : single ? 'Select one answer' : 'Select one or more';
    skip.textContent = value === null ? 'Undo skip' : 'Skip question';
    skip.onclick = () => {
      draft.answers[index] = value === null ? undefined : null;
      showPage(index);
    };
    page.replaceChildren(legend, hint);
    page.oninput = null;
    if (value !== null) {
      const custom = fromMarkup<HTMLInputElement>('<input type="text">');
      custom.maxLength = maxCustomLength;
      custom.value = value?.custom ?? '';
      const list = fromMarkup('<div class="question-options ui-stack"></div>');
      const inputs = options.map(({ label, description }, index) => {
        const row = fromMarkup<HTMLLabelElement>(
          '<label class="ui-list-row"><input class="ui-fixed"><span class="ui-fill"></span></label>',
        );
        const control = required(row.querySelector('input'));
        control.type = single ? 'radio' : 'checkbox';
        control.name = callKey(batch);
        control.value = String(index);
        control.checked = value?.options.includes(index) ?? false;
        const caption = required(row.querySelector('span'));
        const labelRow = fromMarkup('<span class="ui-row ui-wrap"><span></span></span>');
        required(labelRow.firstElementChild).textContent = label;
        if (recommended.includes(index))
          labelRow.append(fromMarkup('<small class="ui-meta">Recommended</small>'));
        caption.append(labelRow);
        if (description) {
          const detail = fromMarkup('<small class="ui-meta"></small>');
          detail.textContent = description;
          caption.append(detail);
        }
        list.append(row);
        return control;
      });
      const customField = ui.field('Custom answer', custom);
      const addCustom = ui.button('Add a custom answer', 'quiet');
      addCustom.prepend(ui.icon('plus'));
      customField.hidden = !custom.value;
      addCustom.hidden = !customField.hidden;
      addCustom.onclick = () => {
        addCustom.hidden = true;
        customField.hidden = false;
        custom.focus();
      };
      page.append(list, addCustom, customField);
      page.oninput = ({ target }) => {
        if (target !== custom && single) custom.value = '';
        const text = custom.value.trim();
        if (single && text) for (const input of inputs) input.checked = false;
        const options = inputs.filter((input) => input.checked).map((input) => Number(input.value));
        draft.answers[index] = options.length || text ? { options, custom: text || undefined } : undefined;
        renderActions();
      };
    }
    renderActions();
  }

  showPage(draft.page);
  return {
    pane,
    tick(now: number) {
      const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
      const text = remaining ? remaining + ' s left' : '';
      if (countdown.textContent !== text) countdown.textContent = text;
      countdown.hidden = !remaining;
    },
    update(next: QuestionBatch, restricted: boolean) {
      deadline = next.state === 'waiting' ? next.deadline : 0;
      blocked = restricted;
      const single = questions.length === 1;
      const label = questions.length + (single ? ' question' : ' questions');
      const queued = next.state === 'queued';
      heading.textContent = queued
        ? single
          ? 'Answer queued'
          : 'Answers queued'
        : label +
          (next.state === 'waiting' ? (single ? ' awaiting an answer' : ' awaiting answers') : ' to answer');
      status.textContent =
        !queued && blocked ? 'Finish the approval or stop the response to submit an answer.' : '';
      status.hidden = !status.textContent;
      page.hidden = footer.hidden = queued;
      renderActions();
    },
  };
}
