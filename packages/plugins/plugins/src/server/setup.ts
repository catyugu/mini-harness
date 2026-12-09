import { Context } from 'mini-harness/cordis';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { resolveModule } from '@mini-harness/platform/modules';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import type { PluginMetadata } from '../shared/metadata.ts';

function presentation(declaration: ProfileEntry): PluginInfo & { metadataError?: string } {
  const { id, name, browser, source, browserSource } = declaration;
  const fallback = {
    title: id.replace(/(^|[-:])(\w)/g, (_, prefix, letter) => (prefix ? ' ' : '') + letter.toUpperCase()),
    description: '',
  };
  const specifier = name ?? browser;
  if (!specifier || specifier.startsWith('.') || isAbsolute(specifier) || specifier.includes(':'))
    return fallback;
  try {
    let url: string;
    try {
      url = resolveModule(specifier + '/locale/en.json', name ? source : browserSource);
    } catch (error) {
      if (
        ['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_MODULE_NOT_FOUND'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      )
        return fallback;
      throw error;
    }
    const path = fileURLToPath(url);
    const { meta } = JSON.parse(readFileSync(path, 'utf8')) as {
      meta?: Record<string, Partial<PluginInfo>>;
    };
    if (meta === undefined) return fallback;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta))
      throw new Error('Invalid plugin locale metadata: ' + path);
    if (!Object.hasOwn(meta, specifier)) return fallback;
    const info = meta[specifier];
    if (!info || typeof info !== 'object' || Array.isArray(info))
      throw new Error('Invalid plugin locale metadata: ' + path);
    const { title = fallback.title, description = fallback.description, icon } = info;
    if (typeof title !== 'string' || !title.trim() || typeof description !== 'string')
      throw new Error('Invalid plugin locale display text: ' + path);
    return { title, description, ...(icon === undefined ? {} : { icon }) };
  } catch (error) {
    return { ...fallback, metadataError: 'Plugin locale: ' + String(error) };
  }
}

export function setup(ctx: Context) {
  const loader = ctx.harnessLoader;
  const profile = ctx.harnessProfile;
  const gateway = ctx.harnessGateway;

  ctx.harnessRoutes.register('GET', '/api/plugins/diagnostics', () =>
    [...loader.values()].flatMap(({ active, options, fiber }) => {
      if (!active || !fiber || options.id.startsWith('@') || options.name === 'cordis:group') return [];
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
          source: options.name.startsWith('mini-harness/plugins/') ? 'built-in' : 'local',
        },
      ];
    }),
  );
  ctx.harnessRoutes.register('GET', '/api/plugins', (): PluginMetadata[] => {
    const { ui, errors } = gateway.bootstrap();
    const published = new Set(ui.map(({ id }) => id));
    return profile.settings.plugins.map((declaration) => {
      const { id, name: module, browser } = declaration;
      const entry = loader.get(id);
      const disabled = entry ? entry.disabled : declaration.disabled === true;
      const error = entry?.error !== undefined ? String(entry.error) : errors?.[id];
      const { title, description, icon, metadataError } = presentation(declaration);
      const diagnostic = error ?? metadataError;
      let state: PluginMetadata['state'] = 'inactive';
      if (disabled) state = 'disabled';
      else if (error) state = 'failed';
      else if (entry?.active || published.has(id)) state = 'ready';
      return {
        id,
        title,
        description,
        ...(icon === undefined ? {} : { icon }),
        ...(module === undefined ? {} : { module }),
        ...(diagnostic === undefined ? {} : { error: diagnostic }),
        external: !(module || browser || '').startsWith('mini-harness/plugins/'),
        state,
      };
    });
  });
}
