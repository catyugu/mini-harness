import { pluginRemote, PluginMetadataSchema } from '../shared/endpoints.ts';
import { Type, Check } from '@mini-harness/transport/endpoint';
import { Context, type Plugin } from '@mini-harness/cordis';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { contributeFrontend, profileModuleParent, resolveModule } from '@mini-harness/platform/modules';
import { fileURLToPath } from 'node:url';
import { profileDirectory } from '@mini-harness/platform/paths';
import { PROFILE_PATCH_FILENAME } from '@mini-harness/cordis-include';

import type { ProfileEntry } from '@mini-harness/cordis-include/profile';
import { entryAddress } from '@mini-harness/scopes';
import type { PluginMetadata } from '../shared/endpoints.ts';

function builtIn(name: string) {
  return name.startsWith('@catyugu/mini-harness/');
}

function presentation(
  declaration: ProfileEntry,
  source: string,
): Pick<PluginMetadata, 'title' | 'description' | 'icon'> & { metadataError?: string } {
  const { id, name } = declaration;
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
      let url: string | undefined;
      const segments = moduleName.split('/');
      const packageParts = moduleName.startsWith('@') ? 2 : 1;
      while (segments.length >= packageParts) {
        try {
          url = resolveModule(segments.join('/') + '/locale/' + locale + '.json', source);
          break;
        } catch (error) {
          if (
            !['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_MODULE_NOT_FOUND'].includes(
              (error as NodeJS.ErrnoException).code ?? '',
            )
          )
            throw error;
          segments.pop();
        }
      }
      if (!url) return;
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
      return resource.meta?.[id] ?? resource.meta?.[moduleName];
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

function setup(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/plugins/frontend/browser');
  const loader = ctx.harnessLoader;
  const profile = ctx.harnessProfile;
  const { paths } = ctx.harnessState;
  const { profile: name, patches } = ctx.harnessLaunch;
  const file = join(profileDirectory(name, paths), PROFILE_PATCH_FILENAME);

  ctx.harnessRoutes.expose(pluginRemote, {
    diagnostics: () =>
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
            source: builtIn(options.name) ? 'built-in' : 'local',
          },
        ];
      }),
    list: (): PluginMetadata[] =>
      profile.entries().map(({ id, runtime, declaration }) => {
        const { name: module } = declaration;
        const entry = loader.get(id);
        const disabled = entry ? entry.disabled : declaration.disabled === true;
        const error = entry?.error !== undefined ? String(entry.error) : undefined;
        const source = profileModuleParent(module ?? '', declaration.source, file, paths.home, patches);
        const { title, description, icon, metadataError } = presentation(declaration, source);
        const diagnostic = error ?? metadataError;
        let state: PluginMetadata['state'] = 'inactive';
        if (disabled) state = 'disabled';
        else if (error) state = 'failed';
        else if (entry?.active) state = 'ready';
        else if (runtime !== profile.runtime) state = 'declared';
        return {
          id,
          title,
          description,
          ...(icon === undefined ? {} : { icon }),
          ...(module === undefined ? {} : { module }),
          ...(diagnostic === undefined ? {} : { error: diagnostic }),
          external: !builtIn(module ?? ''),
          toggle: profile.toggles.includes(declaration.id),
          state,
        };
      }),
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessLoader', 'harnessRoutes', 'harnessState', 'harnessLaunch'],
  apply: setup,
};

export default plugin;
