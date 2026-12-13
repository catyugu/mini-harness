import { build, loadConfigFromFile, mergeConfig, type Manifest, type Plugin } from 'vite';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { browserLibrary } from '@mini-harness/build';
import { sharedModules } from '../apps/web/shared.ts';
import { installedAddress, workspaceExport, type workspacePackages } from '@mini-harness/build/assembly';

function copyLicenses(modules: Iterable<string>) {
  const output = 'dist/browser-licenses';
  mkdirSync(output, { recursive: true });
  const packages = new Set<string>();
  for (const path of modules) {
    if (!path.split(/[\\/]/).includes('node_modules')) continue;
    let directory = dirname(path);
    while (!existsSync(join(directory, 'package.json'))) directory = dirname(directory);
    packages.add(directory);
  }
  for (const directory of packages) {
    const { name } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    const license = readdirSync(directory).find((file) => /^licen[sc]e(?:\.|$)/i.test(file));
    let path: string;
    if (license) path = join(directory, license);
    else if (['@earendil-works/pi-ai', '@earendil-works/pi-schema'].includes(name))
      // The Pi 1.6.0 npm tarballs omit the source repository license.
      path = 'scripts/licenses/pi.LICENSE';
    else throw new Error('Missing license for bundled dependency: ' + name);
    const filename = name.replace(/[^a-zA-Z0-9-]/g, '-');
    copyFileSync(path, join(output, filename + '.LICENSE'));
    const notices = join(directory, 'THIRD_PARTY_NOTICES');
    if (existsSync(notices)) cpSync(notices, join(output, filename + '.NOTICES'), { recursive: true });
  }
  copyFileSync('scripts/licenses/KaTeX-fonts.OFL', join(output, 'KaTeX-fonts.OFL'));
}

export async function buildWeb(workspace: ReturnType<typeof workspacePackages>, packageName: string) {
  const shell = 'apps/web';
  const root = 'apps/web/libraries';
  const runtime = {
    react: './react.ts',
    'react/jsx-runtime': './jsx-runtime.ts',
    'react-dom': './react-dom.ts',
    'react-dom/client': './react-dom-client.ts',
  };
  const aliases = [
    {
      find: packageName + '/cordis',
      replacement: resolve(workspaceExport(workspace, '@mini-harness/cordis').target),
    },
    {
      find: packageName + '/cordis-loader',
      replacement: resolve(workspaceExport(workspace, '@mini-harness/cordis-loader').target),
    },
  ];
  const inputs: Record<string, string> = {};
  const address = (specifier: string) => {
    const { owner, target } = workspaceExport(workspace, specifier);
    const key = '.' + specifier.slice(owner.length);
    const installed = packageName + installedAddress(owner, key).slice(1);
    inputs[installed] = resolve(target);
    return [specifier, installed] as const;
  };
  const specifiers = new Map(sharedModules.map(address));
  const resources = new Map<string, string>();
  // Joint release optimization uses the same Vite inputs as package-local builds.
  for (const owner of workspace.values()) {
    if (owner.directory === shell) continue;
    const directory = resolve(owner.directory);
    const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, undefined, directory);
    if (!loaded) continue;
    const config = loaded.config;
    const configRoot = resolve(directory, config.root ?? '.');
    const input = config.build?.rollupOptions?.input;
    const manifest = config.build?.manifest;
    if (!input || typeof input !== 'object' || Array.isArray(input) || !manifest)
      throw new Error('Expected named Vite inputs and a manifest: ' + owner.name);
    const manifestFile = resolve(
      configRoot,
      config.build?.outDir ?? 'dist',
      manifest === true ? '.vite/manifest.json' : manifest,
    );
    const exports = Object.entries(owner.exports ?? {}).filter(
      ([, target]) => resolve(directory, target) === manifestFile,
    );
    if (!exports.length) throw new Error('Missing Vite manifest export: ' + owner.name);
    for (const [key] of exports)
      resources.set(installedAddress(owner.name, key), posix.join(root, 'manifest.json'));
    for (const [name, file] of Object.entries(input)) {
      if (Object.hasOwn(inputs, name)) throw new Error('Duplicate Vite input: ' + name);
      inputs[name] = resolve(configRoot, file);
    }
  }
  for (const [name, file] of Object.entries(runtime)) inputs[name] = resolve(shell, 'src/react', file);

  const licenses: Plugin = {
    name: 'bundled-licenses',
    generateBundle() {
      copyLicenses(this.getModuleIds());
    },
  };
  const primitives = resolve(workspace.get('@mini-harness/ui-primitives')!.directory).replaceAll('\\', '/');
  await build(
    mergeConfig(browserLibrary(inputs, []), {
      configFile: false,
      resolve: { alias: aliases, dedupe: ['react', 'react-dom'] },
      plugins: [
        licenses,
        {
          name: 'katex-woff2',
          enforce: 'pre',
          transform(css: string, file: string) {
            if (!file.endsWith('/katex/dist/katex.min.css')) return;
            return css.replace(
              /(url\(([^(),;]+)\.woff2\)\s*format\(["']woff2["']\))((?:,\s*url\(\2\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\))+)/g,
              '$1',
            );
          },
        },
      ],
      build: {
        outDir: resolve('dist', root),
        rollupOptions: {
          output: {
            onlyExplicitManualChunks: true,
            manualChunks(id: string) {
              if (id.replaceAll('\\', '/').startsWith(primitives + '/')) return 'ui-primitives';
            },
          },
        },
      },
    }),
  );
  const manifest: Manifest = JSON.parse(readFileSync(join('dist', root, 'manifest.json'), 'utf8'));
  const entries = new Map(
    Object.values(manifest)
      .filter(({ isEntry }) => isEntry)
      .map((entry) => [entry.name, entry]),
  );
  const resource = (name: string) => {
    const entry = entries.get(name);
    if (!entry) throw new Error('Missing browser entry: ' + name);
    return [name, posix.join(root, entry.file)] as const;
  };
  const imports = new Map([...specifiers.values(), ...Object.keys(runtime)].map(resource));

  const publicRoot = 'apps/web/shell';
  await build({
    root: resolve(shell),
    configFile: resolve(shell, 'vite.config.ts'),
    resolve: { dedupe: ['react', 'react-dom'] },
    build: {
      outDir: resolve('dist', publicRoot),
      emptyOutDir: true,
      rollupOptions: {
        external: [...imports.keys(), ...specifiers.keys()],
        output: { paths: (id) => specifiers.get(id) ?? id },
      },
    },
  });
  return {
    manifest: posix.join(root, 'manifest.json'),
    shell: posix.join(publicRoot, 'index.html'),
    imports,
    resources,
  };
}
