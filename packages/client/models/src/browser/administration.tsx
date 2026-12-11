import type { Context } from 'mini-harness/cordis';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import type { InputOf } from '@mini-harness/transport/endpoint';
import { modelEndpoints } from '@mini-harness/models/endpoints';
import type { ProviderInfo } from '@mini-harness/models/providers';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { ProviderManager } from './provider-manager.tsx';
import { en, zh } from './provider-locale.ts';

export function createProviderActions(ctx: Context) {
  return {
    refresh: () => ctx.miniModels.refresh(),
    save: (input: InputOf<typeof modelEndpoints.save>, signal: AbortSignal) =>
      remoteCall(ctx, modelEndpoints.save, input, signal),
    defaults: (id: string, signal: AbortSignal) => remoteCall(ctx, modelEndpoints.defaults, { id }, signal),
    discover: (input: InputOf<typeof modelEndpoints.discover>, signal: AbortSignal) =>
      remoteCall(ctx, modelEndpoints.discover, input, signal),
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
      await remoteCall(
        ctx,
        modelEndpoints.remove,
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
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { models },
      actions: createProviderActions(ctx),
      outlets: {
        'provider-card': ctx.miniSlots.outlet('settings.models.provider-card'),
        'sign-in': ctx.miniSlots.outlet('settings.models.sign-in'),
        footer: ctx.miniSlots.outlet('settings.models.footer'),
      },
    }),
    function ModelsSettings({ signal, useModels, actions, outlets, t, formatError }) {
      const snapshot = useModels((value) => value);
      return snapshot.canManageProviders ? (
        <ProviderManager
          actions={actions}
          outlets={outlets}
          snapshot={snapshot}
          signal={signal}
          t={t}
          formatError={formatError}
        />
      ) : (
        <p className="hint">{t('providedByPlugins')}</p>
      );
    },
    'providers',
  );
  ctx.miniSlots.register('settings.section', View, {
    id: 'models',
    order: 20,
    metadata: { title: { en: 'Model', zh: '模型' }, icon: 'model' },
    children: {
      'settings.models.provider-card': { kind: 'keyed', scope: 'root' },
      'settings.models.sign-in': { kind: 'single', scope: 'root' },
      'settings.models.footer': { kind: 'list', scope: 'root' },
    },
  });
  if (!models.getSnapshot().models.some((model) => model.configured)) settings.open('models');
}
