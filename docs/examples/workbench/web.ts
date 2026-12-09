import type { Context } from 'mini-harness/cordis';
import type { ComposerModel } from 'mini-harness/conversation/composer';
import type { RunProjection } from 'mini-harness/conversation/run-projection';

export const inject = ['miniComposer', 'miniRunProjection'];

export function apply(ctx: Context) {
  const draft: ComposerModel = ctx.miniComposer;
  const runs: RunProjection = ctx.miniRunProjection;
  const signal = ctx.fiber.signal;
  const root = document.createElement('main');
  const title = document.createElement('h1');
  title.textContent = 'Example workbench';
  const messages = document.createElement('div');
  const form = document.createElement('form');
  const input = document.createElement('textarea');
  input.setAttribute('aria-label', 'Workbench input');
  const send = document.createElement('button');
  send.textContent = 'Send';
  form.append(input, send);
  root.append(title, messages, form);
  ctx.effect(() => {
    document.body.append(root);
    return () => root.remove();
  });
  input.oninput = () => draft.setText(input.value);
  form.onsubmit = (event) => {
    event.preventDefault();
    void draft.send();
  };
  function render() {
    if (input.value !== draft.draft().text) input.value = draft.draft().text;
    const timeline = runs.get().history?.timeline ?? [];
    messages.replaceChildren(
      ...timeline.flatMap((entry) => {
        if (entry.type !== 'message') return [];
        const line = document.createElement('p');
        line.textContent =
          entry.role === 'user'
            ? entry.text
            : entry.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ');
        return [line];
      }),
    );
  }
  ctx.on('composer/changed', render);
  runs.subscribe(['history'], render, signal);
  render();
}
