import type { Context } from 'mini-harness/cordis';
import type { Dispatch, SetStateAction, KeyboardEvent } from 'react';
import { promptState } from './prompt-editor.ts';
import { EditorView } from './editor-vendor.ts';
import { optionIndex } from '@mini-harness/ui-components';
import type { ComposerModel, Suggestion } from '../composer-api.ts';
import type { ViewScope } from '@mini-harness/ui-slots/browser/api';

export interface Suggestions {
  entries: readonly Suggestion[];
  selected: number;
  emptyText: string;
  error?: unknown;
}

export const emptySuggestions: Suggestions = { entries: [], selected: -1, emptyText: '' };

export function createComposer(
  ctx: Context,
  { form, suggestions, host }: { form: HTMLFormElement; suggestions: HTMLDivElement; host: HTMLElement },
  setSuggestions: Dispatch<SetStateAction<Suggestions>>,
  signal: AbortSignal,
  model: ComposerModel,
  scope: ViewScope,
  workspaceId: string | undefined,
) {
  const t = ctx.locale.bind('conversation');
  const labels = () => ({ message: t('message') });
  const state = promptState(
    (path) => {
      if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
    },
    (text, start, end, composing) => {
      model.setText(text, start, end);
      if (!composing) refresh();
    },
    labels(),
    { prompt: suggestions.id + '-input', suggestions: suggestions.id },
  );
  const editor = new EditorView({
    parent: host,
    state: state.create(model.getSnapshot().text, model.cursor()),
  });
  const prompt = editor.contentDOM;
  const text = () => editor.state.doc.toString();
  let completion: AbortController | undefined;
  let locked = false;
  prompt.addEventListener(
    'paste',
    (event) => {
      if (locked) return;
      const images = [...(event.clipboardData?.files ?? [])];
      if (images.length) {
        event.preventDefault();
        event.stopPropagation();
        void model.addFiles(images);
      }
    },
    { capture: true, signal },
  );
  type Token = { start: number; end: number; query: string; kind: string };
  let token: Token | undefined;
  function show(entries: Suggestion[], emptyText = '') {
    setSuggestions((previous) => {
      if (!entries.length && !emptyText) return emptySuggestions;
      return {
        entries,
        selected: entries.length ? Math.min(Math.max(previous.selected, 0), entries.length - 1) : -1,
        emptyText,
      };
    });
  }

  function currentToken(): Token | undefined {
    const { from: cursor, to } = editor.state.selection.main;
    if (cursor !== to) return;
    const value = text();
    const match = /(?:^|\s)([^\s\p{L}\p{N}])([^\s]*)$/u.exec(value.slice(0, cursor));
    if (!match) return;
    const [, marker, query] = match;
    if (marker === undefined || query === undefined) return;
    if (marker === '@' && query.startsWith('"')) return;
    const tail = /^\S*/.exec(value.slice(cursor))?.[0] ?? '';
    if (marker === '/' && !/^[\w:-]*$/.test(query + tail)) return;

    return {
      start: cursor - query.length - 1,
      end: cursor + tail.length,
      query,
      kind: marker,
    };
  }

  function hide() {
    completion?.abort();
    completion = undefined;
    token = undefined;
    setSuggestions(emptySuggestions);
  }

  function sync(focus = false) {
    const value = model.getSnapshot().text;
    const before = text();
    const cursor = Math.min(model.cursor(), value.length);
    if (before !== value) {
      hide();
      let from = 0;
      while (from < before.length && from < value.length && before[from] === value[from]) from++;
      let to = before.length;
      let end = value.length;
      while (to > from && end > from && before[to - 1] === value[end - 1]) {
        to--;
        end--;
      }
      editor.dispatch({
        changes: { from, to, insert: value.slice(from, end) },
        selection: { anchor: cursor },
        userEvent: 'input.sync',
      });
    } else if (focus) {
      editor.dispatch({ selection: { anchor: cursor }, userEvent: 'input.sync' });
    } else {
      return;
    }
    if (focus) editor.focus();
    refresh();
  }

  function refresh(force = false) {
    if (locked) {
      hide();
      return;
    }
    const match = currentToken();
    if (
      !force &&
      token &&
      match &&
      token.start === match.start &&
      token.end === match.end &&
      token.query === match.query &&
      token.kind === match.kind
    )
      return;
    hide();
    if (!match) return;
    const provider = model.completer(match.kind, form);
    if (!provider) return;
    token = match;
    const controller = new AbortController();
    completion = controller;
    void Promise.resolve()
      .then(() =>
        provider({
          query: match.query,
          scope,
          workspaceId,
          signal: controller.signal,
          show: (entries, emptyText) => {
            if (!controller.signal.aborted) show(entries, emptyText);
          },
          replace: (value, mode) => {
            if (controller.signal.aborted || locked) return;
            const insert = value + (value && !mode && !/^\s/.test(text().slice(match.end)) ? ' ' : '');
            hide();
            editor.focus();
            editor.dispatch({
              changes: { from: match.start, to: match.end, insert },
              selection: { anchor: match.start + insert.length },
              userEvent: 'input.complete',
            });
            if (!mode) hide();
          },
        }),
      )
      .catch((error) => {
        if (!controller.signal.aborted) setSuggestions({ ...emptySuggestions, error });
      });
  }

  prompt.addEventListener(
    'compositionend',
    () =>
      queueMicrotask(() => {
        if (!signal.aborted) refresh();
      }),
    { signal },
  );
  prompt.addEventListener('click', () => refresh(), { signal });
  function keydown(
    event: KeyboardEvent<HTMLFormElement>,
    { entries, selected, emptyText, error }: Suggestions,
  ) {
    if (
      !prompt.contains(event.target as Node) ||
      locked ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      editor.composing ||
      event.keyCode === 229
    )
      return;
    const selectedEntry = entries[selected];
    if (event.key === 'Escape' && (entries.length || emptyText || error !== undefined)) {
      event.preventDefault();
      event.stopPropagation();
      hide();
    } else if (entries.length && optionIndex(event.key, selected, entries.length) !== undefined) {
      event.preventDefault();
      const index = optionIndex(event.key, selected, entries.length)!;
      setSuggestions((previous) => ({ ...previous, selected: index }));
      suggestions.children.item(index)?.scrollIntoView({ block: 'nearest' });
    } else if (
      !event.shiftKey &&
      selectedEntry &&
      (event.key === 'Tab' || (event.key === 'Enter' && !model.isCommand()))
    ) {
      event.preventDefault();
      selectedEntry.run(event.key === 'Tab');
    } else if (!event.shiftKey && event.key === 'Enter') {
      event.preventDefault();
      form.requestSubmit();
    }
  }
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!prompt.contains(event.target as Node) && !suggestions.contains(event.target as Node)) hide();
    },
    { signal },
  );
  const subscriptions = [
    ctx.locale.subscribe(() => {
      editor.dispatch({ effects: state.localize(labels()) });
      refresh(true);
    }),
    ctx.on('composer/changed', (focus, identity) => sync(focus && identity === model.identity)),
    ctx.on('composer/completions-changed', () => refresh(true)),
    ctx.on('composer/focus', () => {
      if (ctx.miniComposer.identity === model.identity) editor.focus();
    }),
  ];
  signal.addEventListener(
    'abort',
    () => {
      completion?.abort();
      subscriptions.forEach((dispose) => dispose());
      editor.destroy();
    },
    { once: true },
  );
  refresh();
  return {
    setLocked(value: boolean) {
      if (locked === value) return;
      locked = value;
      editor.dispatch({ effects: state.lock(value) });
      if (locked) hide();
    },
    keydown,
    updateSuggestions(selected: number) {
      if (selected < 0) prompt.removeAttribute('aria-activedescendant');
      else prompt.setAttribute('aria-activedescendant', suggestions.id + '-option-' + selected);
    },
  };
}
