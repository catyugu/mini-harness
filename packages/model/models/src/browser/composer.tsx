import css from './style.module.css';
import type { ComposerModel } from '@mini-harness/conversation-composer/client';
import type { Context } from '@mini-harness/cordis';
import type { ModelSummary, ThinkingLevel } from '@mini-harness/llm';
import { ModelPicker } from './model-picker-view.tsx';
import type { ModelPickerHandle } from '../client.ts';

export function registerModelControls(ctx: Context) {
  const model: ComposerModel = ctx.miniComposer;
  const catalog = ctx.miniModels;
  const picker = { current: null as ModelPickerHandle | null };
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
          hooks: { composer: model, catalog, session: ctx.miniSessions.source(sessionId) },
          picker,
          select: ({ provider, id, thinkingLevels }: ModelSummary) => {
            const next = { provider, id };
            const options = model.getSnapshot().options;
            const { thinkingLevel } = options;
            if (thinkingLevel != null && !thinkingLevels.includes(thinkingLevel))
              model.setOptions({ ...options, model: next, thinkingLevel: null });
            else if (options.model?.provider !== next.provider || options.model.id !== next.id)
              model.setOptions({ ...options, model: next });
          },
          think: (thinkingLevel: ThinkingLevel | null) => {
            const options = model.getSnapshot().options;
            if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
          },
        }),
        locale: 'models',
      },
      function ModelControls({ useComposer, scopeId, useCatalog, useSession, picker, ...controls }) {
        const options = useComposer((draft) => draft.options);
        const awaiting = useComposer((draft) => draft.awaitingAcceptance);
        const directory = useCatalog((value) => value);
        const previous = useSession((state) => state?.data?.selection);
        const loading = useSession((state) => Boolean(scopeId && !state?.data));
        return (
          <div className={css['model-controls']!}>
            <ModelPicker
              models={directory.models}
              recent={loading ? undefined : (directory.recent ?? undefined)}
              options={options}
              previous={previous}
              locked={loading || awaiting}
              ref={picker}
              {...controls}
            />
          </div>
        );
      },
    ),
  );
}
