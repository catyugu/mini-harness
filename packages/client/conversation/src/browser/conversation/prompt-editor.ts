import {
  Decoration,
  defaultKeymap,
  EditorState,
  EditorView,
  history,
  historyKeymap,
  keymap,
  placeholder,
  ViewPlugin,
  WidgetType,
} from './editor-vendor.ts';
import { referenceButton, references } from './file-references.ts';

export function promptState(
  open: (path: string) => void,
  change: (value: string, start: number, end: number, composing: boolean) => void,
) {
  class FileReference extends WidgetType {
    constructor(readonly path: string) {
      super();
    }
    override eq(other: FileReference) {
      return this.path === other.path;
    }
    toDOM() {
      return referenceButton(this.path, open);
    }
  }

  function decorations(state: EditorState) {
    return Decoration.set(
      references(state.doc.toString()).map(({ start, end, path }) =>
        Decoration.replace({ widget: new FileReference(path) }).range(start, end),
      ),
    );
  }

  const widgets = ViewPlugin.define(
    (view) => ({
      ranges: decorations(view.state),
      update(update) {
        if (update.docChanged) this.ranges = decorations(update.state);
      },
    }),
    {
      decorations: (value) => value.ranges,
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.ranges ?? Decoration.none),
    },
  );

  const extensions = [
    history(),
    keymap.of([...historyKeymap, ...defaultKeymap]),
    EditorView.lineWrapping,
    widgets,
    placeholder('Ask anything…'),
    EditorView.cspNonce.of(
      document.querySelector('meta[name="editor-style"]')?.getAttribute('content') ?? '',
    ),
    EditorView.contentAttributes.of({
      id: 'prompt',
      'aria-label': 'Message',
      'aria-controls': 'suggestions',
      'aria-autocomplete': 'list',
      'aria-multiline': 'true',
      spellcheck: 'true',
    }),
    EditorView.updateListener.of((update) => {
      if (
        (update.docChanged || update.selectionSet) &&
        !update.transactions.some((transaction) => transaction.isUserEvent('input.sync'))
      ) {
        const { from, to } = update.state.selection.main;
        change(update.state.doc.toString(), from, to, update.view.composing);
      }
    }),
  ];
  return (doc: string, cursor: number) =>
    EditorState.create({
      doc,
      extensions,
      selection: { anchor: Math.min(cursor, doc.length) },
    });
}
