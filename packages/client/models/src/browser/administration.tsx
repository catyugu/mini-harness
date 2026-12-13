import css from './style.module.css';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ProviderInfo } from '@mini-harness/models';
import { ProviderManager } from './provider-manager.tsx';
import { en, zh } from './provider-locale.ts';

export function createProviderActions(ctx: Context) {
  const remote = ctx['remote.models'];
  return {
    refresh: () => ctx.miniModels.refresh(),
    save: remote.save,
    defaults: (id: string, signal: AbortSignal) => remote.defaults({ id }, signal),
    discover: remote.discover,
    confirmProtocol: (signal: AbortSignal) =>
      ctx.miniDialogs.confirm(
        { en: en.changeProtocolConfirmation, zh: zh.changeProtocolConfirmation },
        {
          title: { en: en.changeProtocol, zh: zh.changeProtocol },
          confirmLabel: { en: en.saveChanges, zh: zh.saveChanges },
          signal,
        },
      ),
    async remove(provider: ProviderInfo, signal: AbortSignal) {
      const confirmation = provider.custom ? 'removeCustomConfirmation' : 'removeConfirmation';
      if (
        !(await ctx.miniDialogs.confirm(
          {
            en: en[confirmation].replace('{name}', provider.name),
            zh: zh[confirmation].replace('{name}', provider.name),
          },
          {
            title: { en: en.removeProvider, zh: zh.removeProvider },
            confirmLabel: { en: en.remove, zh: zh.remove },
            signal,
          },
        ))
      )
        return false;
      await remote.remove(
        { id: provider.id, entryId: provider.entryId, version: provider.version },
        signal,
      );
      return true;
    },
  };
}
export type ProviderActions = ReturnType<typeof createProviderActions>;

export function registerModelSettings(ctx: Context) {
  ctx.locale.register('providers', { en, zh });
  const { miniSettings: settings, miniModels: models } = ctx;

  ctx.miniSlots.inject('settings.section', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.section',
        id: 'model',
        order: 20,
        label: { en: 'Model', zh: '模型' },
        metadata: { icon: 'model' },
        inject: () => ({ hooks: { models }, actions: createProviderActions(ctx) }),
        locale: 'providers',
      },
      function ModelsSettings({ signal, useModels, actions, t, formatError }) {
        const snapshot = useModels((value) => value);
        return snapshot.canManageProviders ? (
          <ProviderManager
            actions={actions}
            snapshot={snapshot}
            signal={signal}
            t={t}
            formatError={formatError}
          />
        ) : (
          <p className={css['provider-status']!}>{t('providedByPlugins')}</p>
        );
      },
    ),
  );
  if (!models.getSnapshot().models.some((model) => model.configured)) settings.open('model');
}
