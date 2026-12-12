import type { Context } from '@catyugu/mini-harness/cordis';
import type { ComposerDraft } from '@catyugu/mini-harness/conversation/composer';
import { Button } from '@catyugu/mini-harness/ui-primitives';
import type { SlotViewProps, SnapshotSelector, PropsLocale } from '@catyugu/mini-harness/ui-slots';

export function replaceComposer(ctx: Context) {
  const model = ctx.miniComposer;
  ctx.miniSlots.inject('conversation.composer-view', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-view',
        select: () => true,
        priority: -1,
        inject: () => ({
          hooks: { draft: model },
          send: () => void model.send(),
          setText: (text: string, start: number, end: number) => model.setText(text, start, end),
          addFiles: (files: File[]) => void model.addFiles(files),
          remove: (index: number) => model.removeAttachment(index),
        }),
        locale: 'example-panel',
      },
      ReplacementComposer,
    ),
  );
}
function ReplacementComposer({
  useDraft,
  send,
  setText,
  addFiles,
  remove,
  t,
}: SlotViewProps &
  PropsLocale<'example-panel'> & {
    useDraft: SnapshotSelector<Readonly<ComposerDraft>>;
    send(): void;
    setText(text: string, start: number, end: number): void;
    addFiles(files: File[]): void;
    remove(index: number): void;
  }) {
  const { text, attachments, loading, awaitingAcceptance } = useDraft((value) => value);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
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
