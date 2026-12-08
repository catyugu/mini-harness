import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Button } from 'mini-harness/ui-components';

export function replaceComposer(ctx: Context) {
  const { miniComposer: model, miniRunProjection: runs } = ctx;
  const subscribeStatus = (listener: () => void) => runs.subscribe(['status'], listener);
  const readStatus = () => runs.get().status;

  ctx.miniSlots.registerView(
    'conversation.composer-view',
    function ReplacementComposer({ signal }) {
      const { text, attachments, loading, awaitingAcceptance } = useSyncExternalStore(
        model.subscribe,
        model.draft,
      );
      const status = useSyncExternalStore(subscribeStatus, readStatus);

      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!signal.aborted) void model.send();
          }}
        >
          <textarea
            aria-label="Replacement message"
            value={text}
            onChange={({ currentTarget }) => {
              if (!signal.aborted)
                model.setText(currentTarget.value, currentTarget.selectionStart, currentTarget.selectionEnd);
            }}
          />
          <input
            type="file"
            multiple
            aria-label="Replacement attachments"
            onChange={({ currentTarget }) => {
              if (signal.aborted) return;
              void model.addFiles([...(currentTarget.files ?? [])]);
              currentTarget.value = '';
            }}
          />
          <div>
            {attachments.map(({ name }, index) => (
              <Button
                key={index}
                onClick={() => {
                  if (!signal.aborted) model.removeAttachment(index);
                }}
              >
                Remove {name}
              </Button>
            ))}
          </div>
          <Button type="submit" disabled={loading || awaitingAcceptance || status === 'loading'}>
            Send replacement message
          </Button>
        </form>
      );
    },
    { key: 'composer', priority: 1 },
  );
}
