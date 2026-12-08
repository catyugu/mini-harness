import { useLayoutEffect, useRef } from 'react';
import { IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';

export function registerAttachments(ctx: Context) {
  const model = ctx.miniComposer;
  ctx.miniSlots.registerView(
    'conversation.composer',
    function AttachmentPicker({ signal }) {
      const input = useRef<HTMLInputElement>(null);
      const open = () => {
        if (!signal.aborted) input.current?.click();
      };
      useLayoutEffect(
        () =>
          model.command({
            name: 'file',
            aliases: ['attach', 'upload'],
            group: 'Add',
            description: 'Upload files from your device',
            run: open,
          }),
        [signal],
      );
      return (
        <span className="slot-portal">
          <IconButton name="attach" label="Attach files" onClick={open} />
          <input
            ref={input}
            type="file"
            name="attachments"
            multiple
            hidden
            onChange={({ currentTarget }) => {
              if (signal.aborted) return;
              void model
                .addFiles([...(currentTarget.files ?? [])])
                .catch((error) => ctx.emit('conversation/feedback', error));
              currentTarget.value = '';
            }}
          />
        </span>
      );
    },
    { key: 'attachments', order: -10 },
  );
}
