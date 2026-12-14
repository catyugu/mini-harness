import css from './style.module.css';
import type { ComposerModel } from '@mini-harness/conversation/client';
import type { Context } from '@mini-harness/cordis';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm';
import { ModelPicker } from './model-picker-view.tsx';
import { thinkingPreference } from '@mini-harness/llm';
import type { ModelPickerHandle } from '../client.ts';

export function registerModelControls(ctx: Context) {
  const model: ComposerModel = ctx.miniComposer;
  const { miniSelection: selection, miniModels: catalog } = ctx;
  const picker = { current: null as ModelPickerHandle | null };
  function adoptRecent() {
    const draft = model.getSnapshot();
    if (selection.activeConversation || draft.options.model || draft.awaitingAcceptance) return;
    const { recent, models } = catalog.getSnapshot();
    if (
      recent &&
      models.some(
        ({ configured, provider, id }) => configured && provider === recent.provider && id === recent.id,
      )
    )
      model.setOptions({ ...draft.options, model: recent });
  }
  ctx.on('composer/changed', adoptRecent);
  ctx.effect(() => catalog.subscribe(adoptRecent));
  adoptRecent();
  model.command({
    name: 'model',
    group: { en: 'Conversation', zh: '对话' },
    description: { en: 'Choose a configured model', zh: '选择已配置的模型' },
    run() {
      if (!picker.current) throw new Error(ctx.locale.bind('models')('pickerUnavailable'));
      picker.current.open();
    },
  });

  ctx.miniSlots.inject('conversation.composer-primary', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-primary',
        key: 'primary',
        children: {
          'conversation.model.label': { kind: 'single', scope: 'optional-resource' },
          'conversation.model.options': { kind: 'list', scope: 'optional-resource' },
          'conversation.model.pane': { kind: 'keyed', scope: 'optional-resource' },
        },
        inject: (sessionId) => ({
          hooks: { composer: model, selection, catalog, session: ctx.miniSessions.source(sessionId) },
          picker,
          select: (next: ModelChoice) => {
            const { model: old, thinkingLevel, ...options } = model.getSnapshot().options;
            if (old?.provider === next.provider && old?.id === next.id) return;
            const summary = catalog
              .getSnapshot()
              .models.find(({ provider, id }) => provider === next.provider && id === next.id);
            model.setOptions({
              ...options,
              model: next,
              ...(thinkingLevel === undefined
                ? {}
                : {
                    thinkingLevel:
                      thinkingLevel === null ||
                      thinkingLevel === 'off' ||
                      summary?.thinkingLevels.includes(thinkingLevel)
                        ? thinkingLevel
                        : null,
                  }),
            });
          },
          think: (thinkingLevel: ThinkingLevel | null) => {
            const options = model.getSnapshot().options;
            if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
          },
        }),
        locale: 'models',
      },
      function ModelControls({
        signal,
        useComposer,
        useSelection,
        useCatalog,
        useSession,
        renderSlot,
        picker,
        select,
        think,
        t,
        text,
        formatError,
      }) {
        useSelection((value) => value.sessionId);
        const draft = useComposer((value) => value);
        const options = draft.options;
        const directory = useCatalog((value) => value);
        const state = useSession((value) => value);
        const previous = state?.data?.selection?.model;
        const recent = directory.recent;
        const choice =
          options.model ??
          previous ??
          directory.models.find(
            ({ configured, provider, id }) => configured && provider === recent?.provider && id === recent.id,
          );
        const summary = directory.models.find(
          (entry) => entry.provider === choice?.provider && entry.id === choice.id,
        );
        const thinking = thinkingPreference(options.thinkingLevel, state?.data?.selection?.thinkingLevel);
        const levels: ThinkingLevel[] = [
          'off',
          ...(summary?.thinkingLevels ?? []).filter((level) => level !== 'off'),
        ];
        return (
          <div className={css['model-controls']!}>
            <ModelPicker
              directory={directory}
              choice={choice ?? null}
              select={select}
              think={think}
              thinking={thinking && levels.includes(thinking) ? thinking : null}
              levels={levels}
              locked={draft.loading || draft.awaitingAcceptance}
              signal={signal}
              ref={picker}
              renderSlot={renderSlot}
              t={t}
              text={text}
              formatError={formatError}
            />
          </div>
        );
      },
    ),
  );
}
