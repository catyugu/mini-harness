import type { Context } from 'mini-harness/cordis';
import type { SessionState } from '@mini-harness/client-conversation/browser/session-data';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { Select } from '@mini-harness/ui-components';
import type { SlotProps } from '@mini-harness/ui-slots/browser/api';
import { thinkingPreference } from '@mini-harness/llm/selection';
import { previewModel } from './selection.ts';

const emptySession: Observable<SessionState | undefined> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
};

export function registerModelControls(ctx: Context) {
  const { miniComposer, miniModels: catalog, miniSessions: sessions } = ctx;
  miniComposer.command({
    name: 'model',
    group: { en: 'Conversation', zh: '对话' },
    description: { en: 'Choose a configured model', zh: '选择已配置的模型' },
    run({ source }) {
      const button = source.elements.namedItem('model');
      if (!(button instanceof HTMLButtonElement) || !button.checkVisibility() || button.disabled)
        throw new Error(ctx.locale.bind('models')('pickerUnavailable'));
      button.click();
    },
  });
  const View = ctx.miniSlots.bind((owner: Observable<SlotProps<'conversation.input.model'>>, signal) => {
    const { scope, workspaceId } = owner.getSnapshot();
    const model = miniComposer.forScope(scope, signal, workspaceId);
    return {
      hooks: {
        composer: model,
        catalog,
        session: scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : emptySession,
      },
      Picker: ctx.miniSlots.factory('models.picker'),
      select(next: ModelChoice) {
        if (owner.getSnapshot().locked) return;
        const options = model.getSnapshot().options;
        if (options.model?.provider !== next.provider || options.model?.id !== next.id)
          model.setOptions({ ...options, model: next });
      },
      think(thinkingLevel: ThinkingLevel | null) {
        if (owner.getSnapshot().locked) return;
        const options = model.getSnapshot().options;
        if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
      },
    };
  }, 'models')(function ModelControls({
    signal,
    locked,
    useComposer,
    useCatalog,
    useSession,
    Picker,
    select,
    think,
    t,
  }) {
    const options = useComposer((value) => value.options);
    const directory = useCatalog((value) => value);
    const state = useSession((value) => value);
    const choice = previewModel(directory, state?.data?.selection?.model, options);
    const thinking = thinkingPreference(options.thinkingLevel, state?.data?.selection?.thinkingLevel);
    const levels: ThinkingLevel[] = [
      'off',
      ...(choice?.thinkingLevels ?? []).filter((level) => level !== 'off'),
    ];
    const currentThinking = thinking && levels.includes(thinking) ? thinking : null;
    return (
      <div className="model-controls ui-row">
        <Picker name="model" choice={choice ?? null} select={select} variant="quiet" disabled={locked} />
        {levels.length > 1 && (
          <Select
            label={t('thinking')}
            aria-label={t('thinking') + ': ' + t(currentThinking ?? 'default')}
            signal={signal}
            disabled={locked}
            variant="quiet"
            options={[
              { value: null, label: t('default') },
              ...levels.map((value) => ({ value, label: t(value) })),
            ]}
            value={currentThinking}
            onChange={think}
          />
        )}
      </div>
    );
  });
  ctx.miniSlots.register('conversation.input.model', View, {});
}
