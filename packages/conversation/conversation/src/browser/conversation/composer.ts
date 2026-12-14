import css from '../style.module.css';
import type { Context } from '@mini-harness/cordis';
import type { Dispatch, SetStateAction, KeyboardEvent } from 'react';
import { promptState } from './prompt-editor.ts';
import { EditorView } from '@codemirror/view';
import type { Suggestion } from '../client.ts';

export interface Suggestions {
  groups: ReadonlyMap<string, readonly Suggestion[]>;
  selected: number;
  emptyText: string;
  error?: unknown;
}

export const emptySuggestions: Suggestions = { groups: new Map(), selected: -1, emptyText: '' };

export function createComposer(
  ctx: Context,
  { form, suggestions, host }: { form: HTMLFormElement; suggestions: HTMLDivElement; host: HTMLElement },
  setSuggestions: Dispatch<SetStateAction<Suggestions>>,
  signal: AbortSignal,
) {
  const { miniComposer: model, miniSelection: selection } = ctx;
  const t = ctx.locale.bind('conversation');
  const labels = () => ({ placeholder: t('promptPlaceholder'), message: t('message') });
  const state = promptState(
    (path) => {
      const workspaceId = selection.selectedWorkspace;
      if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
    },
    (text, start, end, composing) => {
      model.setText(text, start, end);
      if (!composing) refresh();
    },
    labels(),
  );
  const editor = new EditorView({
    parent: host,
    state: state.create(model.getSnapshot().text, model.cursor()),
  });
  const prompt = editor.contentDOM;
  let visit = ctx.miniSessions.current.signal;
  const text = () => editor.state.doc.toString();
  let completion: AbortController | undefined;
  prompt.addEventListener(
    'paste',
    (event) => {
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
    const groups = new Map<string, Suggestion[]>();
    for (const entry of entries) {
      const group = entry.group ? ctx.locale.resolveText(entry.group) : '';
      const items = groups.get(group) ?? [];
      items.push(entry);
      groups.set(group, items);
    }
    const commands = token?.kind === '/';
    setSuggestions((previous) => {
      if (!entries.length && !emptyText) return emptySuggestions;
      const active = commands ? [...previous.groups.values()].flat()[previous.selected]?.label : undefined;
      const index = [...groups.values()].flat().findIndex((entry) => entry.label === active);
      return {
        groups,
        selected: index >= 0 ? index : Math.min(Math.max(previous.selected, 0), entries.length - 1),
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
    if (visit !== ctx.miniSessions.current.signal) {
      visit = ctx.miniSessions.current.signal;
      hide();
      editor.setState(state.create(value, cursor));
    } else if (before !== value) {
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

  const position = () => positionSuggestions(form, suggestions);

  function refresh(force = false) {
    const match = currentToken();
    const same =
      token &&
      match &&
      token.start === match.start &&
      token.end === match.end &&
      token.query === match.query &&
      token.kind === match.kind;
    if (same && !force) return;
    if (same && match.kind === '/') completion?.abort();
    else hide();
    if (!match) return;
    const provider = model.completer(match.kind);
    if (!provider) return;
    token = match;
    const controller = new AbortController();
    completion = controller;
    void Promise.resolve()
      .then(() =>
        provider({
          query: match.query,
          signal: controller.signal,
          show: (entries, emptyText) => {
            if (!controller.signal.aborted) show(entries, emptyText);
          },
          replace: (value, mode) => {
            if (controller.signal.aborted) return;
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

  const resize = new ResizeObserver(position);
  resize.observe(form);
  window.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('resize', position, { signal });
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
    { groups, selected, emptyText, error }: Suggestions,
  ) {
    if (
      !prompt.contains(event.target as Node) ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      editor.composing ||
      event.keyCode === 229
    )
      return;
    const entries = [...groups.values()].flat();
    const selectedEntry = entries[selected];
    if (event.key === 'Escape' && (entries.length || emptyText || error !== undefined)) {
      event.preventDefault();
      event.stopPropagation();
      hide();
    } else if (entries.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      event.stopPropagation();
      const index = (selected + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      setSuggestions((previous) => ({ ...previous, selected: index }));
      document.getElementById('input-option-' + index)?.scrollIntoView({ block: 'nearest' });
    } else if (
      !event.shiftKey &&
      selectedEntry &&
      (event.key === 'Tab' || (event.key === 'Enter' && !model.isCommand()))
    ) {
      event.preventDefault();
      event.stopPropagation();
      selectedEntry.run(event.key === 'Tab');
    } else if (!event.shiftKey && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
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
    ctx.on('composer/changed', sync),
    ctx.on('composer/completions-changed', () => refresh(true)),
    ctx.on('composer/focus', () => editor.focus()),
  ];
  signal.addEventListener(
    'abort',
    () => {
      completion?.abort();
      resize.disconnect();
      subscriptions.forEach((dispose) => dispose());
      editor.destroy();
    },
    { once: true },
  );
  refresh();
  return {
    keydown,
    updateSuggestions(selected: number) {
      if (selected < 0) prompt.removeAttribute('aria-activedescendant');
      else prompt.setAttribute('aria-activedescendant', 'input-option-' + selected);
      position();
    },
  };
}

function positionSuggestions(form: HTMLFormElement, suggestions: HTMLDivElement) {
  if (suggestions.hidden) return;
  const bounds = form.getBoundingClientRect();
  const above = Math.max(0, bounds.top - 14);
  const below = Math.max(0, (window.visualViewport?.height ?? innerHeight) - bounds.bottom - 14);
  const openBelow = below > above && above < 230;
  suggestions.classList.toggle(css['suggestions-below']!, openBelow);
  suggestions.style.maxHeight = Math.min(285, openBelow ? below : above) + 'px';
}
