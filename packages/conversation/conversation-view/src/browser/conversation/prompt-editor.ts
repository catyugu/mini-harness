import { Compartment, EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap, placeholder, ViewPlugin } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { referenceButton, references } from './file-references.ts';

export function promptState(
  open: (path: string) => void,
  change: (value: string, start: number, end: number, composing: boolean) => void,
  labels: { placeholder: string; message: string },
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

  const localization = new Compartment();
  const localized = (labels: { placeholder: string; message: string }) => [
    placeholder(labels.placeholder),
    EditorView.contentAttributes.of({
      id: 'prompt',
      'aria-label': labels.message,
      'aria-controls': 'suggestions',
      'aria-autocomplete': 'list',
      'aria-multiline': 'true',
      spellcheck: 'true',
    }),
  ];
  let currentLabels = labels;
  const extensions = () => [
    history(),
    keymap.of([...historyKeymap, ...defaultKeymap]),
    EditorView.lineWrapping,
    widgets,
    localization.of(localized(currentLabels)),
    EditorView.cspNonce.of(
      document.querySelector('meta[name="editor-style"]')?.getAttribute('content') ?? '',
    ),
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
  return {
    localize(labels: { placeholder: string; message: string }) {
      currentLabels = labels;
      return localization.reconfigure(localized(labels));
    },
    create: (doc: string, cursor: number) =>
      EditorState.create({
        doc,
        extensions: extensions(),
        selection: { anchor: Math.min(cursor, doc.length) },
      }),
  };
}
