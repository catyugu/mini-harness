import type { Context } from 'mini-harness/cordis';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { ChoicePicker } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { thinkingPreference } from '@mini-harness/llm/selection';
import type { ClientSession } from '@mini-harness/client-conversation/browser/session-data';
import type { ModelPickerHandle } from './api.ts';
import { previewModel } from './selection.ts';

export function registerModelControls(ctx: Context) {
  const { miniComposer: model, miniSelection: selection, miniModels: catalog } = ctx;
  let session: ClientSession | undefined;
  const attach = () => {
    session = selection.activeConversation
      ? ctx.miniSessions.acquire(
          selection.activeConversation,
          AbortSignal.any([selection.signal, ctx.fiber.signal]),
        )
      : undefined;
  };
  ctx.on('selection/changed', attach);
  attach();
  const empty = { getSnapshot: () => undefined, subscribe: (_listener: () => void) => () => {} };
  const picker = { current: null as ModelPickerHandle | null };
  const outlet = ctx.miniSlots.outlet('models.picker');
  model.command({
    name: 'model',
    group: { en: 'Conversation', zh: '对话' },
    description: { en: 'Choose a configured model', zh: '选择已配置的模型' },
    run() {
      if (!picker.current) throw new Error(ctx.locale.bind('models')('pickerUnavailable'));
      picker.current.open();
    },
  });
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { composer: model, selection, catalog, session: () => session ?? empty },
      outlet,
      picker,
      select: (next: ModelChoice) => {
        const old = model.getSnapshot().options.model;
        if (old?.provider !== next.provider || old?.id !== next.id) model.setOptions({ model: next });
      },
      think: (thinkingLevel: ThinkingLevel | null) => {
        const options = model.getSnapshot().options;
        if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
      },
    }),
    function ModelControls({
      signal,
      useComposer,
      useSelection,
      useCatalog,
      useSession,
      outlet,
      picker,
      select,
      think,
      t,
    }) {
      useSelection((value) => value.sessionId);
      const options = useComposer((value) => value.options);
      const directory = useCatalog((value) => value);
      const state = useSession((value) => value);
      const choice = previewModel(directory, state?.history?.selection?.model, options);
      const thinking = thinkingPreference(options.thinkingLevel, state?.history?.selection?.thinkingLevel);
      const levels: ThinkingLevel[] = [
        'off',
        ...(choice?.thinkingLevels ?? []).filter((level) => level !== 'off'),
      ];
      return (
        <div className="model-controls ui-row">
          <Slot
            outlet={outlet}
            signal={signal}
            owner={{ choice: choice ?? null, select, variant: 'quiet', ref: picker }}
          />
          <ChoicePicker
            label={t('thinking')}
            signal={signal}
            choices={
              levels.length > 1
                ? [
                    { value: null, label: t('default') },
                    ...levels.map((value) => ({ value, label: t(value) })),
                  ]
                : []
            }
            value={thinking && levels.includes(thinking) ? thinking : null}
            onSelect={think}
          />
        </div>
      );
    },
    'models',
  );
  ctx.miniSlots.register('conversation.composer-primary', View, { key: 'primary' });
}
