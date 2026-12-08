import { useLayoutEffect, useRef } from 'react';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { providerManager } from './provider-manager.ts';
import type { Context } from 'mini-harness/cordis';

export function registerModelSettings(ctx: Context) {
  const { miniSettings: settings, miniModels: models } = ctx;
  ctx.miniSettingsRegistry.registerSection({ id: 'model', title: 'Model', icon: 'model', order: 20 });
  ctx.miniSettingsRegistry.register(
    browserPluginId(ctx),
    {
      id: 'providers',
      sectionId: 'model',
      View({ signal }) {
        const ref = useRef<HTMLDivElement>(null);
        useLayoutEffect(() => {
          const lifetime = new AbortController();
          const own = AbortSignal.any([signal, lifetime.signal]);
          const manager = providerManager(ctx, models.get, models.refresh, own);
          settings.onClose(manager.reset, own);
          models.subscribe(manager.render, own);
          ref.current!.append(manager.content);
          return () => {
            lifetime.abort();
            manager.content.remove();
          };
        }, [signal]);
        return <div ref={ref} className="slot-portal" />;
      },
    },
    browserPluginSettings(ctx),
  );
  if (!models.get().models.some((model) => model.configured)) settings.open('model');
}
