import { Context, type Entry } from 'mini-harness/cordis';
import { readPluginPackage, resolveModule } from '@mini-harness/platform/modules';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import type { PluginMetadata } from '../shared/metadata.ts';

function presentation(declaration: ProfileEntry, entry: Entry | undefined): PluginInfo {
  const module = declaration.module ?? declaration.browser;
  const description = module || '';
  const fallback = {
    title: declaration.id.replace(
      /(^|[-:])(\w)/g,
      (_, prefix, letter) => (prefix ? ' ' : '') + letter.toUpperCase(),
    ),
    description,
  };
  let staticInfo: Partial<PluginInfo> | undefined;
  if (module && !module.startsWith('mini-harness/')) {
    try {
      const path = fileURLToPath(
        entry?.module?.url ?? resolveModule(module, declaration.source ?? declaration.browserSource),
      );
      staticInfo = readPluginPackage(path).metadata as Partial<PluginInfo>;
    } catch {
      // Optional display information has no effect on activation.
    }
  }
  const runtime = entry?.module?.metadata as Partial<PluginInfo> | undefined;
  return { ...fallback, ...staticInfo, ...runtime };
}

export function setup(ctx: Context) {
  const add = (method: string, path: string, handler: Parameters<typeof ctx.harnessRoutes.register>[2]) =>
    ctx.effect(() => ctx.harnessRoutes.register(method, path, handler));
  const loader = ctx.harnessLoader;
  const profile = ctx.harnessProfile;
  const gateway = ctx.harnessGateway;

  add('GET', '/api/plugins/diagnostics', () =>
    [...loader.values()].flatMap(({ active, options, fiber }) => {
      if (!active || !fiber || options.id.startsWith('@') || options.module === 'cordis:group') return [];
      return [
        {
          id: options.id,
          services: Object.fromEntries(
            Object.keys(fiber.inject).flatMap((name) => {
              const provider = fiber.committed?.[name]?.ctx.fiber;
              return provider ? [[name, provider.entry?.options.id ?? 'application']] : [];
            }),
          ),
          provides: [...fiber.provisions].map(({ name }) => name),
          scope: entryAddress(fiber).scope?.split(':')[0] ?? 'application',
          source: options.module.startsWith('mini-harness/plugins/') ? 'built-in' : 'local',
        },
      ];
    }),
  );
  add('GET', '/api/plugins', (): PluginMetadata[] => {
    const { ui, errors } = gateway.bootstrap();
    const published = new Set(ui.map(({ id }) => id));
    return profile.settings.plugins.map((declaration) => {
      const { id, disabled, module, browser } = declaration;
      const entry = loader.get(id);
      const error = entry?.error !== undefined ? String(entry.error) : errors?.[id];
      const { title, description, icon } = presentation(declaration, entry);
      return {
        id,
        title,
        description,
        icon,
        module,
        error,
        external: !(module || browser || '').startsWith('mini-harness/plugins/'),
        state: disabled
          ? 'disabled'
          : error
            ? 'failed'
            : entry?.active || published.has(id)
              ? 'ready'
              : 'inactive',
      };
    });
  });
}
