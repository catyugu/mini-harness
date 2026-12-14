import css from '../style.module.css';
import type { Context } from '@mini-harness/cordis';
import type { Dispatch, SetStateAction, KeyboardEvent } from 'react';
import { promptState } from './prompt-editor.ts';
import { EditorView } from '@codemirror/view';
import type { Suggestion } from '../client.ts';

type Candidate = Suggestion & { name: string; section: string };

export interface Suggestions {
  entries: readonly Candidate[];
  selected: number;
  emptyText: string;
  error?: unknown;
}

export const emptySuggestions: Suggestions = { entries: [], selected: -1, emptyText: '' };

function sectionKey(group: Suggestion['group']) {
  if (!group) return '';
  return JSON.stringify(typeof group === 'string' ? [group, group] : [group.en, group.zh ?? group.en]);
}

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
  function show(suggestions: Suggestion[], emptyText = '') {
    const commands = token?.kind === '/';
    let entries = suggestions.map((entry) => ({
      ...entry,
      name: (commands && entry.label.replace(/^\/(?:[\w-]+:)*/, '')) || entry.label,
      section: sectionKey(entry.group),
    }));
    if (commands) {
      const groups = new Map<string, Candidate[]>();
      const names = new Map<string, number>();
      for (const entry of entries) {
        const group = groups.get(entry.section) ?? [];
        group.push(entry);
        groups.set(entry.section, group);
        names.set(entry.name, (names.get(entry.name) ?? 0) + 1);
      }
      entries = [...groups.values()].flat();
      for (const entry of entries) if (names.get(entry.name)! > 1) entry.name = entry.label;
    }
    setSuggestions((previous) => {
      if (!entries.length && !emptyText) return emptySuggestions;
      const active = commands ? previous.entries[previous.selected]?.label : undefined;
      const index = entries.findIndex((entry) => entry.label === active);
      return {
        entries,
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
    if (!same) hide();
    else completion?.abort();
    if (!match) return;
    const provider = model.completer(match.kind);
    if (!provider) return hide();
    token = match;
    const controller = new AbortController();
    completion = controller;
    void Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) return;
        let published = false;
        const result = provider({
          query: match.query,
          signal: controller.signal,
          show: (entries, emptyText) => {
            if (controller.signal.aborted) return;
            published = true;
            show(entries, emptyText);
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
        });
        if (!published && !controller.signal.aborted) setSuggestions(emptySuggestions);
        return result;
      })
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
    { entries, selected, emptyText, error }: Suggestions,
  ) {
    if (
      !prompt.contains(event.target as Node) ||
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
    } else if (entries.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      event.stopPropagation();
      const index = (selected + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      setSuggestions((previous) => ({ ...previous, selected: index }));
      suggestions.querySelector('#input-option-' + index)?.scrollIntoView({ block: 'nearest' });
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
