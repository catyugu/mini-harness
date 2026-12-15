import { build, mergeConfig, type Plugin } from 'vite';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { browserLibrary } from '@mini-harness/build';
import { entryTarget, installedAddress, type workspacePackages } from '@mini-harness/build/assembly';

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
      // The Pi npm tarballs omit the source repository license.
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
  const shell = 'packages/app/web-app/src/browser';
  const root = 'web-app/libraries';
  const runtime = {
    react: './react.ts',
    'react/jsx-runtime': './jsx-runtime.ts',
    'react-dom': './react-dom.ts',
    'react-dom/client': './react-dom-client.ts',
  };
  const inputs: Record<string, string> = {};
  const specifiers = new Map<string, string>();
  const features: string[] = [];
  for (const { name: owner, directory, exports: entries = {} } of workspace.values()) {
    for (const [key, target] of Object.entries(entries)) {
      const address = packageName + installedAddress(owner, key).slice(1);
      const frontend = key === './frontend/browser' || key.startsWith('./frontend/browser/');
      if (!frontend && (typeof target === 'string' || !target.browser)) continue;
      const source = entryTarget(target, 'browser');
      if (!source) throw new Error('Missing browser target: ' + address);
      inputs[address] = resolve(directory, source);
      if (frontend) features.push(address);
      else specifiers.set(owner + (key === '.' ? '' : key.slice(1)), address);
    }
  }
  for (const [name, file] of Object.entries(runtime)) inputs[name] = resolve(shell, 'react', file);

  const licenses: Plugin = {
    name: 'bundled-licenses',
    generateBundle() {
      copyLicenses(this.getModuleIds());
    },
  };
  const primitives = resolve(workspace.get('@mini-harness/ui-primitives')!.directory).replaceAll('\\', '/');
  const output = await build(
    mergeConfig(browserLibrary(inputs), {
      configFile: false,
      resolve: { dedupe: ['react', 'react-dom'] },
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
            entryFileNames: ({ name }: { name: string }) =>
              name.replaceAll('@', '').replaceAll('/', '-') + '.js',
            onlyExplicitManualChunks: true,
            manualChunks(id: string) {
              if (id.replaceAll('\\', '/').startsWith(primitives + '/')) return 'ui-primitives';
            },
          },
        },
      },
    }),
  );
  if (!('output' in output)) throw new Error('Expected browser build output');
  const entries = new Map(
    output.output.flatMap((chunk) =>
      chunk.type === 'chunk' && chunk.isEntry ? [[chunk.name, chunk.fileName] as const] : [],
    ),
  );
  const resource = (name: string) => {
    const entry = entries.get(name);
    if (!entry) throw new Error('Missing browser entry: ' + name);
    return [name, posix.join(root, entry)] as const;
  };
  const imports = new Map([...specifiers.values(), ...Object.keys(runtime)].map(resource));
  const frontendExports = new Map(features.map(resource));

  const publicRoot = 'web-app/shell';
  await build({
    root: resolve(shell),
    configFile: false,
    base: './',
    resolve: { dedupe: ['react', 'react-dom'] },
    build: {
      target: 'es2022',
      modulePreload: false,
      outDir: resolve('dist', publicRoot),
      emptyOutDir: true,
      rollupOptions: {
        external: [...imports.keys(), ...specifiers.keys()],
        output: { paths: (id) => specifiers.get(id) ?? id },
      },
    },
  });
  return {
    resources: root,
    shell: posix.join(publicRoot, 'index.html'),
    imports,
    frontendExports,
  };
}
