import type { EditorSelection } from '@catyugu/mini-harness/conversation-view/client';
import type { Context } from '@catyugu/mini-harness/cordis';

const select: EditorSelection = () => true;

export function replaceComposer(ctx: Context) {
  const model = ctx.miniComposer;
  ctx.miniSlots.inject('conversation.editor', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.editor',
        select,
        priority: -1,
        inject: () => ({
          hooks: { draft: model },
          setText: (text: string, start: number, end: number) => model.setText(text, start, end),
        }),
        locale: 'example-panel',
      },
      function ReplacementEditor({ useDraft, setText, t }) {
        const value = useDraft((draft) => draft.text);
        return (
          <textarea
            aria-label={t('message')}
            value={value}
            onChange={({ currentTarget }) =>
              setText(currentTarget.value, currentTarget.selectionStart, currentTarget.selectionEnd)
            }
          />
        );
      },
    ),
  );
}
