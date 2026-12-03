import type { Context } from 'mini-harness/cordis';
import type {} from 'mini-harness/conversation/navigation';
import type {} from 'mini-harness/conversation/run-projection';
import type { ComposerModel } from 'mini-harness/conversation/composer';
import type { SlotRenderer } from 'mini-harness/ui-slots';

export function replaceComposer(ctx: Context) {
  const model: ComposerModel = ctx.miniComposer;
  const { harnessBrowser: browser, miniRunProjection: runs } = ctx;
  const renderComposer: SlotRenderer = (signal) => {
    const form = document.createElement('form');
    const prompt = document.createElement('textarea');
    prompt.setAttribute('aria-label', 'Replacement message');
    prompt.addEventListener(
      'input',
      () => model.setText(prompt.value, prompt.selectionStart, prompt.selectionEnd),
      { signal },
    );

    const files = document.createElement('input');
    files.type = 'file';
    files.multiple = true;
    files.setAttribute('aria-label', 'Replacement attachments');
    files.addEventListener(
      'change',
      () => {
        void model.addFiles([...(files.files ?? [])]).catch(browser.report);
        files.value = '';
      },
      { signal },
    );
    const attachments = document.createElement('div');
    const send = document.createElement('button');
    send.textContent = 'Send replacement message';
    form.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        void model.send().catch(browser.report);
      },
      { signal },
    );
    form.append(prompt, files, attachments, send);

    function render() {
      const { text, attachments: selected, loading, awaitingAcceptance } = model.draft();
      if (prompt.value !== text) prompt.value = text;
      attachments.replaceChildren(
        ...selected.map(({ name }, index) => {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = 'Remove ' + name;
          remove.addEventListener('click', () => model.removeAttachment(index), { signal });
          return remove;
        }),
      );
      send.disabled = loading || awaitingAcceptance || runs.get().status === 'loading';
    }
    model.subscribe(render, signal);
    runs.subscribe(['status'], render, signal);
    render();
    return form;
  };
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer-view', renderComposer, { key: 'composer', priority: 1 }),
  );
}
