import { pluginEndpoints as endpoints, PluginMetadataSchema } from '../shared/endpoints.ts';
import { Type, Check } from '@mini-harness/transport/endpoint';
import { Context } from 'mini-harness/cordis';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { resolveModule } from '@mini-harness/platform/modules';
import { fileURLToPath } from 'node:url';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { profileEntries, type ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import type { PluginMetadata } from '../shared/metadata.ts';

/** Exports identify modules; the resolved package descriptor identifies their bundle. */
function packageIdentity(declaration: ProfileEntry): Pick<PluginMetadata, 'packageName' | 'version'> {
  if (!declaration.name || declaration.name === 'cordis:group') return {};
  try {
    const url = resolveModule(declaration.name, declaration.source);
    if (!url.startsWith('file:')) return {};
    let directory = dirname(realpathSync(fileURLToPath(url)));
    for (;;) {
      const path = join(directory, 'package.json');
      if (existsSync(path)) {
        const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
        const schema = Type.Object({
          name: Type.String({ minLength: 1 }),
          version: Type.Optional(Type.String()),
        });
        if (!Check(schema, value)) return {};
        return {
          packageName: value.name,
          ...(value.version === undefined ? {} : { version: value.version }),
        };
      }
      const parent = dirname(directory);
      if (parent === directory) return {};
      directory = parent;
    }
  } catch {
    // Unresolved entries retain their own identity and activation diagnostics.
    return {};
  }
}

function presentation(declaration: ProfileEntry): PluginInfo & { metadataError?: string } {
  const { id, name, source } = declaration;
  const fallback = {
    title: id.replace(/(^|[-:])(\w)/g, (_, prefix, letter) => (prefix ? ' ' : '') + letter.toUpperCase()),
    description: '',
  };
  const specifier = name;
  if (!specifier || specifier.startsWith('.') || isAbsolute(specifier) || specifier.includes(':'))
    return fallback;
  const moduleName = specifier;
  try {
    function readLocale(locale: string) {
      let url: string;
      try {
        url = resolveModule(moduleName + '/locale/' + locale + '.json', source);
      } catch (error) {
        if (
          ['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_MODULE_NOT_FOUND'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        )
          return;
        throw error;
      }
      const path = fileURLToPath(url);
      const resource: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const schema = Type.Object({
        meta: Type.Optional(
          Type.Record(
            Type.String(),
            Type.Object({
              title: Type.Optional(Type.String({ minLength: 1 })),
              description: Type.Optional(Type.String()),
              icon: PluginMetadataSchema.properties.icon,
            }),
          ),
        ),
      });
      if (!Check(schema, resource)) throw new Error('Invalid plugin locale metadata: ' + path);
      return resource.meta?.[moduleName];
    }
    const english = readLocale('en');
    if (!english) return fallback;
    const chinese = readLocale('zh');
    const title = english.title ?? fallback.title;
    const description = english.description ?? fallback.description;
    return {
      title: chinese?.title ? { en: title, zh: chinese.title } : title,
      description: chinese?.description ? { en: description, zh: chinese.description } : description,
      ...(english.icon === undefined ? {} : { icon: english.icon }),
    };
  } catch (error) {
    return { ...fallback, metadataError: 'Plugin locale: ' + String(error) };
  }
}

export function setup(ctx: Context) {
  const loader = ctx.harnessLoader;
  const profile = ctx.harnessProfile;
  const gateway = ctx.harnessGateway;

  ctx.harnessRoutes.register(endpoints.diagnostics, () =>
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
  ctx.harnessRoutes.register(endpoints.list, (): PluginMetadata[] => {
    const { errors } = gateway.bootstrap();
    return profileEntries(profile.settings.plugins).map(({ id, declaration }) => {
      const { name: module } = declaration;
      const entry = loader.get(id);
      const disabled = entry ? entry.disabled : declaration.disabled === true;
      const error = entry?.error !== undefined ? String(entry.error) : errors?.[id];
      const { title, description, icon, metadataError } = presentation(declaration);
      const diagnostic = error ?? metadataError;
      let state: PluginMetadata['state'] = 'inactive';
      if (disabled) state = 'disabled';
      else if (error) state = 'failed';
      else if (entry?.active) state = 'ready';
      return {
        id,
        title,
        description,
        ...(icon === undefined ? {} : { icon }),
        ...(module === undefined ? {} : { module }),
        ...packageIdentity(declaration),
        ...(diagnostic === undefined ? {} : { error: diagnostic }),
        external: !(module || '').startsWith('mini-harness/plugins/'),
        state,
      };
    });
  });
}
