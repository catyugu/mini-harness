import { build, mergeConfig, type Manifest, type Plugin } from 'vite';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { browserLibrary } from '@mini-harness/build';
import { frontends, libraries } from '../apps/web/libraries.ts';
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
  const specifiers = new Map(libraries.map(address));
  const features = new Map(frontends.map(address));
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
  const frontendExports = new Map([...features.values()].map(resource));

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
  const icons = workspace.get('@mini-harness/ui-primitives');
  if (!icons) throw new Error('Missing UI primitives');
  cpSync(join(icons.directory, 'public/file-icons'), join('dist', publicRoot, 'file-icons'), {
    recursive: true,
  });
  return {
    manifest: posix.join(root, 'manifest.json'),
    shell: posix.join(publicRoot, 'index.html'),
    imports,
    frontendExports,
  };
}
