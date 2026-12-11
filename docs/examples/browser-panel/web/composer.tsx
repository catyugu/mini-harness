import type { Context } from 'mini-harness/cordis';
import type { ComposerDraft, ComposerViewProps } from 'mini-harness/conversation/composer';
import { Button } from 'mini-harness/ui-components';
import type { Observable } from 'mini-harness/ui-runtime/observable';
import type { SnapshotSelector, PropsLocale } from 'mini-harness/ui-slots';

export function replaceComposer(ctx: Context) {
  ctx.miniSlots.register(
    'conversation.composer',
    ctx.miniSlots.bind(
      (owner: Observable<ComposerViewProps & { matched: true }>, signal) => {
        const { scope, workspaceId } = owner.getSnapshot();
        const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
        return {
          hooks: { draft: model },
          send: (source: HTMLFormElement) => void model.send(source),
          setText: (text: string, start: number, end: number) => model.setText(text, start, end),
          addFiles: (files: File[]) => void model.addFiles(files),
          remove: (index: number) => model.removeAttachment(index),
        };
      },
      ReplacementComposer,
      'example-panel',
    ),
    { id: 'example-composer', priority: 0, select: () => true as const },
  );
}
function ReplacementComposer({
  useDraft,
  send,
  setText,
  addFiles,
  remove,
  t,
}: ComposerViewProps &
  PropsLocale<'example-panel'> & {
    useDraft: SnapshotSelector<Readonly<ComposerDraft>>;
    send(source: HTMLFormElement): void;
    setText(text: string, start: number, end: number): void;
    addFiles(files: File[]): void;
    remove(index: number): void;
  }) {
  const { text, attachments, loading, awaitingAcceptance } = useDraft((value) => value);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send(event.currentTarget);
      }}
    >
      <textarea
        aria-label={t('message')}
        value={text}
        onChange={({ currentTarget }) =>
          setText(currentTarget.value, currentTarget.selectionStart, currentTarget.selectionEnd)
        }
      />
      <input
        type="file"
        name="attachments"
        multiple
        aria-label={t('attachments')}
        onChange={({ currentTarget }) => {
          addFiles([...(currentTarget.files ?? [])]);
          currentTarget.value = '';
        }}
      />
      <div>
        {attachments.map(({ name, key }, index) => (
          <Button key={key} onClick={() => remove(index)}>
            {t('remove', { name })}
          </Button>
        ))}
      </div>
      <Button type="submit" disabled={loading || awaitingAcceptance}>
        {t('send')}
      </Button>
    </form>
  );
}
