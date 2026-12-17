import { pluginRemote } from '../shared/endpoints.ts';
import { Type, Check } from '@mini-harness/transport/endpoint';
import { Context, type Plugin } from '@mini-harness/cordis';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { extname, isAbsolute, join } from 'node:path';
import { contributeFrontend, profileModuleParent, resolveModule } from '@mini-harness/platform/modules';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { profileDirectory } from '@mini-harness/platform/paths';
import { PROFILE_PATCH_FILENAME } from '@mini-harness/cordis-include';

import type { ProfileEntry } from '@mini-harness/cordis-include/profile';
import { entryAddress } from '@mini-harness/scopes';
import type { PluginMetadata } from '../shared/endpoints.ts';

function builtIn(name: string) {
  return name.startsWith('@catyugu/mini-harness/');
}

function resolveResource(specifier: string, resource: string, source: string) {
  const segments = specifier.split('/');
  const packageParts = specifier.startsWith('@') ? 2 : 1;
  while (segments.length >= packageParts) {
    try {
      return resolveModule(segments.join('/') + '/' + resource, source);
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
}

const iconMediaTypes = new Map([
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);
const maxIconBytes = 256 * 1024;

function readIcon(specifier: string, source: string) {
  const url = resolveResource(specifier, 'icon', source);
  if (!url) return;
  const file = realpathSync.native(fileURLToPath(url));
  const packageName = specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');
  const manifest = findPackageJSON(pathToFileURL(file));
  if (!manifest || JSON.parse(readFileSync(manifest, 'utf8')).name !== packageName)
    throw new Error('Icon must remain inside its owning package');
  const mediaType = iconMediaTypes.get(extname(file).toLowerCase());
  if (!mediaType) throw new Error('Icon must be SVG, PNG, JPEG, or WebP');
  const info = statSync(file);
  if (!info.isFile() || info.size > maxIconBytes)
    throw new Error('Icon must be a regular file of at most 256 KiB');
  const bytes = readFileSync(file);
  if (bytes.length > maxIconBytes) throw new Error('Icon exceeds 256 KiB');
  return `data:${mediaType};base64,${bytes.toString('base64')}`;
}

function presentation(
  declaration: ProfileEntry,
  source: string,
): Pick<PluginMetadata, 'title' | 'description' | 'icon'> & { metadataError?: string } {
  const { id, name } = declaration;
  const fallbackTitle = id.replace(
    /(^|[-:])(\w)/g,
    (_, prefix, letter) => (prefix ? ' ' : '') + letter.toUpperCase(),
  );
  const result: Pick<PluginMetadata, 'title' | 'description' | 'icon'> & { metadataError?: string } = {
    title: fallbackTitle,
    description: '',
  };
  if (!name || name.startsWith('.') || isAbsolute(name) || name.includes(':')) return result;
  const moduleName = name;
  try {
    function readLocale(locale: string) {
      const url = resolveResource(moduleName, 'locale/' + locale + '.json', source);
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
            }),
          ),
        ),
      });
      if (!Check(schema, resource)) throw new Error('Invalid plugin locale metadata: ' + path);
      return resource.meta?.[id] ?? resource.meta?.[moduleName];
    }
    const english = readLocale('en');
    if (english) {
      const chinese = readLocale('zh');
      const title = english.title ?? fallbackTitle;
      const description = english.description ?? '';
      result.title = chinese?.title ? { en: title, zh: chinese.title } : title;
      result.description = chinese?.description ? { en: description, zh: chinese.description } : description;
    }
  } catch (error) {
    result.metadataError = 'Plugin locale: ' + String(error);
  }
  try {
    const icon = readIcon(moduleName, source);
    if (icon !== undefined) result.icon = icon;
  } catch (error) {
    const diagnostic = 'Plugin icon: ' + String(error);
    result.metadataError = result.metadataError ? result.metadataError + '\n\n' + diagnostic : diagnostic;
  }
  return result;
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
        const lifecycle = entry?.observedState;
        const error = lifecycle === 'failed' ? String(entry?.error) : undefined;
        const source = profileModuleParent(module ?? '', declaration.source, file, paths.home, patches);
        const { title, description, icon, metadataError } = presentation(declaration, source);
        const diagnostic = error ?? metadataError;
        const external = !builtIn(module ?? '');
        let state: PluginMetadata['state'] = 'inactive';
        if (disabled) state = 'disabled';
        else if (lifecycle === 'failed') state = 'failed';
        else if (lifecycle === 'active') state = 'ready';
        else if (runtime !== profile.runtime) state = 'declared';
        return {
          id,
          title,
          description,
          ...(icon === undefined ? {} : { icon }),
          ...(module === undefined ? {} : { module }),
          ...(diagnostic === undefined ? {} : { error: diagnostic }),
          external,
          toggle: !external && profile.toggles.includes(declaration.id),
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
