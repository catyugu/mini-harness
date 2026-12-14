import { RemoteStore } from '@mini-harness/ui-runtime';
import { providerRemote } from '../shared/endpoints.ts';
import type { Context } from '@mini-harness/cordis';
import type { ModelsData } from '@mini-harness/models';
import type { ProviderInfo } from '../index.ts';
import { ProviderManager } from './provider-manager.tsx';
import { en, zh } from './provider-locale.ts';

function createProviderActions(ctx: Context, refresh: () => Promise<void>) {
  const remote = ctx['remote.provider-pi'];
  return {
    refresh,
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
      await remote.remove({ id: provider.id, version: provider.version }, signal);
      return true;
    },
  };
}
export type ProviderActions = ReturnType<typeof createProviderActions>;

async function setup(ctx: Context) {
  const state = new RemoteStore(ctx.fiber.signal, () => ctx['remote.provider-pi'].directory({}));
  ctx.miniProjections.register('provider-pi', state);
  await state.refresh();
  ctx.locale.register('providers', { en, zh });
  const settings = ctx.miniSettings;
  const models: ModelsData = ctx.miniModels;
  const actions = createProviderActions(ctx, async () => {
    await Promise.all([state.refresh(), models.refresh()]);
  });

  ctx.miniSlots.inject('settings.section', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.section',
        id: 'model',
        order: 20,
        label: { en: 'Model', zh: '模型' },
        metadata: { icon: 'model' },
        inject: () => ({ hooks: { providers: state }, actions }),
        locale: 'providers',
      },
      function ModelsSettings({ signal, useProviders, actions, t, formatError }) {
        const snapshot = useProviders((value) => value);
        return (
          <ProviderManager
            actions={actions}
            snapshot={snapshot}
            signal={signal}
            t={t}
            formatError={formatError}
          />
        );
      },
    ),
  );
  if (!models.getSnapshot().models.some((model) => model.configured)) settings.open('model');
}

export default {
  inject: {
    'remote.provider-pi': providerRemote,
    miniProjections: null,
    miniModels: null,
    miniSettings: null,
    miniSlots: null,
    miniDialogs: null,
    locale: null,
  },
  apply: setup,
};
