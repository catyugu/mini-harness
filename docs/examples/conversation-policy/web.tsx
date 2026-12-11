import { clientConfig } from 'mini-harness/ui-runtime/config';
import { SelectField } from 'mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type {} from 'mini-harness/locale';
import type { Observable } from 'mini-harness/ui-runtime/observable';
import type { SlotViewProps } from 'mini-harness/ui-slots';
import { ConfigSchema } from './shared.ts';

declare module 'mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-policy': 'label' | 'readOnly' | 'standard';
  }
}
export const inject = ['miniSlots', 'miniConfig', 'locale'];
export function apply(ctx: Context) {
  ctx.locale.register('example-policy', {
    en: { label: 'Example tool policy', readOnly: 'Read-only', standard: 'Standard' },
    zh: { label: '示例工具策略', readOnly: '只读', standard: '标准' },
  });
  const form = clientConfig(ctx, ConfigSchema);
  ctx.miniSlots.register(
    'conversation.input.permission',
    ctx.miniSlots.bind(
      (_: Observable<SlotViewProps<'session-maybe'>>) => ({
        hooks: { config: form },
        save: form.save,
      }),
      function Policy({ useConfig, save, t, signal, formatError }) {
        const state = useConfig((value) => value);
        return (
          <SelectField
            signal={signal}
            name="mode"
            label={t('label')}
            value={state.config.mode}
            disabled={!state.editable}
            reason={state.reason}
            formatError={formatError}
            save={(mode) => save({ mode }, state.version)}
            options={[
              { value: 'read-only', label: t('readOnly') },
              { value: 'standard', label: t('standard') },
            ]}
          />
        );
      },
      'example-policy',
    ),
    { priority: 10 },
  );
}
