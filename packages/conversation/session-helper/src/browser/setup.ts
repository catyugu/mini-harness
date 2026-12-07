import type { Context } from 'mini-harness/cordis';

const setup = (ctx: Context) => {
  ctx.effect(() =>
    ctx.miniMessages.registerAction({
      id: 'session-helper:copy',
      label: 'Copy message',
      successLabel: 'Copied',
      icon: 'copy',
      order: 10,
      visible: ({ target }) => Boolean(target.rawText),
      async run({ target }) {
        await navigator.clipboard.writeText(target.rawText);
      },
    }),
  );
  ctx.effect(() =>
    ctx.miniMessages.registerAction({
      id: 'session-helper:edit',
      label: 'Edit message',
      icon: 'edit',
      order: 20,
      visible: ({ target, leafId }) => target.type === 'user-message' && leafId !== undefined,
      async run({ target, sessionId, leafId, signal }) {
        if (target.type !== 'user-message' || leafId === undefined) return;
        return ctx.miniComposer.beginEdit(
          { sessionId, message: target.message, text: target.rawText, expectedLeafId: leafId },
          signal,
        );
      },
    }),
  );
};

export default { inject: ['miniMessages', 'miniComposer'], apply: setup };
