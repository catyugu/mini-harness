import { Context, type Entry, type Plugin } from 'mini-harness/cordis';
import { resolveModule } from '@mini-harness/platform/modules';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import type { PluginMetadata } from '../shared/metadata.ts';

function presentation(
  declaration: ProfileEntry,
  entry: Entry | undefined,
  config: Plugin.Base['Config'],
): PluginInfo {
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
      let folder = dirname(
        fileURLToPath(
          entry?.module?.url ?? resolveModule(module, declaration.source ?? declaration.browserSource),
        ),
      );
      for (;;) {
        try {
          staticInfo = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8'));
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break;
        }
        try {
          staticInfo = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).miniHarness?.plugin;
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(folder) === folder) break;
          folder = dirname(folder);
        }
      }
    } catch {
      // Optional display information has no effect on activation.
    }
  }
  const runtime = entry?.module?.metadata as Partial<PluginInfo> | undefined;
  const schema = (config as Plugin.Base['Config'] & { jsonSchema?: PluginInfo['configSchema'] })?.jsonSchema;
  return {
    ...fallback,
    ...staticInfo,
    ...runtime,
    configSchema: schema ?? runtime?.configSchema ?? staticInfo?.configSchema,
  };
}

export function setup(ctx: Context) {
  const add = (method: string, path: string, handler: Parameters<typeof ctx.harnessRoutes.register>[2]) =>
    ctx.effect(() => ctx.harnessRoutes.register(method, path, handler));
  const loader = ctx.harnessLoader;
  const profile = ctx.harnessProfile;
  const gateway = ctx.harnessGateway;

  add('GET', '/api/plugins/diagnostics', () =>
    [...loader.values()].flatMap(({ active, options, fiber }) => {
      if (!active || !fiber) return [];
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
          scope: options.id.includes('/') ? options.id.split(':')[0] : 'application',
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
      const { title, description, icon, configSchema } = presentation(declaration, entry, gateway.schema(id));
      return {
        id,
        title,
        description,
        icon,
        configSchema,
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
