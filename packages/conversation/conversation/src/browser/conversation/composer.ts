import type { Context } from 'mini-harness/cordis';
import type { PromptEditor } from './prompt-editor.ts';
import type { ComposerCommand, Suggestion } from '../composer-api.ts';

interface SuggestionSnapshot {
  entries: readonly Suggestion[];
  selected: number;
  emptyText: string;
}

export function createSuggestions() {
  const empty: SuggestionSnapshot = { entries: [], selected: -1, emptyText: '' };
  let snapshot = empty;
  const listeners = new Set<() => void>();
  function publish(next: SuggestionSnapshot) {
    if (snapshot === next) return;
    snapshot = next;
    listeners.forEach((listener) => listener());
  }
  return {
    get: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear: () => publish(empty),
    show(entries: Suggestion[], index = 0, emptyText = '') {
      publish(
        entries.length || emptyText
          ? { entries, selected: entries.length ? Math.min(index, entries.length - 1) : -1, emptyText }
          : empty,
      );
    },
    highlight(selected: number) {
      if (snapshot.selected !== selected) publish({ ...snapshot, selected });
    },
  };
}

export function createComposer(
  ctx: Context,
  form: HTMLFormElement,
  suggestions: HTMLDivElement,
  state: ReturnType<typeof createSuggestions>,
  editor: PromptEditor,
  signal: AbortSignal,
) {
  const { miniComposer: model } = ctx;
  const prompt = editor.element;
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
  const unsubscribe = state.subscribe(() => {
    const { selected } = state.get();
    if (selected < 0) prompt.removeAttribute('aria-activedescendant');
    else prompt.setAttribute('aria-activedescendant', 'input-option-' + selected);
  });

  function currentToken(): Token | undefined {
    if (editor.start !== editor.end) return;
    const cursor = editor.start;
    const match = /(?:^|\s)([^\s\p{L}\p{N}])([^\s]*)$/u.exec(editor.value.slice(0, cursor));
    if (!match) return;
    const [, marker, query] = match;
    if (marker === '@' && query.startsWith('"')) return;
    if (marker !== '/' && !model.completer(marker)) return;
    const tail = /^\S*/.exec(editor.value.slice(cursor))?.[0] ?? '';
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
    state.clear();
  }

  function replace(text: string, match: Pick<Token, 'start' | 'end'>) {
    hide();
    editor.focus();
    editor.replace(match.start, match.end, text);
  }

  async function useCommand(command: ComposerCommand, match: Pick<Token, 'start' | 'end'>, complete = false) {
    if (command.run && !complete) {
      replace('', match);
      try {
        await command.run();
      } catch (error) {
        ctx.emit('conversation/feedback', error);
      }
    } else {
      const space = !complete && !/^\s/.test(editor.value.slice(match.end)) ? ' ' : '';
      replace('/' + command.name + space, match);
      if (!complete) hide();
    }
  }

  function submittedCommand() {
    const match = /^\/([\w:-]+)$/.exec(editor.value.trim());
    if (!match) return;
    const name = match[1].toLowerCase();
    return model
      .matchCommands(name)
      .find((command) =>
        command.run
          ? [command.name, ...(command.aliases ?? [])].some((key) => key.toLowerCase() === name)
          : command.name === match[1],
      );
  }

  function submitCommand() {
    const command = submittedCommand();
    if (!command?.run) return false;
    void useCommand(command, { start: 0, end: editor.value.length });
    return true;
  }

  const position = () => positionSuggestions(form, suggestions);

  function refresh(force = false) {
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
    token = match;
    if (match.kind === '/') {
      state.show(
        model.matchCommands(match.query).map((command) => ({
          label: '/' + command.name,
          group: command.group ?? 'Plugin',
          description: command.description,
          run: (complete) => void useCommand(command, match, complete),
        })),
      );
    } else {
      const provider = model.completer(match.kind);
      if (!provider) return;
      const controller = new AbortController();
      completion = controller;
      void Promise.resolve()
        .then(() =>
          provider({
            query: match.query,
            signal: controller.signal,
            show: (entries, emptyText) => {
              if (!controller.signal.aborted)
                state.show(entries, Math.max(state.get().selected, 0), emptyText);
            },
            replace: (text) => {
              if (!controller.signal.aborted)
                replace(text + (/^\s/.test(editor.value.slice(match.end)) ? '' : ' '), match);
            },
          }),
        )
        .catch((error) => {
          if (!controller.signal.aborted) state.show([], 0, error.message);
        });
    }
  }

  prompt.addEventListener(
    'draft-change',
    () => {
      if (!editor.composing) refresh();
      requestAnimationFrame(position);
    },
    { signal },
  );
  window.addEventListener('resize', position, { signal });
  window.visualViewport?.addEventListener('resize', position, { signal });
  prompt.addEventListener('compositionend', () => queueMicrotask(() => refresh()), { signal });
  prompt.addEventListener('click', () => refresh(), { signal });
  prompt.addEventListener(
    'keyup',
    (event) => {
      if (state.get().entries.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) refresh();
    },
    { signal },
  );
  prompt.addEventListener(
    'keydown',
    (event) => {
      const { entries, selected, emptyText } = state.get();
      if (event.isComposing || editor.composing || (!entries.length && !emptyText)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        hide();
        return;
      }
      if (!entries.length) return;
      if (event.key === 'Enter' && !event.shiftKey && submittedCommand()) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const index = (selected + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
        state.highlight(index);
        suggestions.children.item(index)?.scrollIntoView({ block: 'nearest' });
      } else if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
        event.preventDefault();
        entries[selected].run(event.key === 'Tab');
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!prompt.contains(event.target as Node) && !suggestions.contains(event.target as Node)) hide();
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      hide();
      unsubscribe();
    },
    { once: true },
  );
  return {
    resetSuggestions: hide,
    submitCommand,
    refresh,
  };
}

export function positionSuggestions(form: HTMLFormElement, suggestions: HTMLDivElement) {
  if (suggestions.hidden) return;
  const bounds = form.getBoundingClientRect();
  const above = Math.max(0, bounds.top - 14);
  const below = Math.max(0, (window.visualViewport?.height ?? innerHeight) - bounds.bottom - 14);
  const openBelow = below > above && above < 230;
  suggestions.classList.toggle('suggestions-below', openBelow);
  suggestions.style.maxHeight = Math.min(285, openBelow ? below : above) + 'px';
}
