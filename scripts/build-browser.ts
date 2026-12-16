import { build, mergeConfig, type Plugin } from 'vite';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { browserLibrary } from '@mini-harness/build';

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

export async function buildBrowser(inputs: Record<string, string>, primitivesDirectory: string) {
  const root = 'browser';
  const entries = {
    ...inputs,
    react: resolve('scripts/react/react.ts'),
    'react/jsx-runtime': resolve('scripts/react/jsx-runtime.ts'),
    'react-dom': resolve('scripts/react/react-dom.ts'),
    'react-dom/client': resolve('scripts/react/react-dom-client.ts'),
  };

  const licenses: Plugin = {
    name: 'bundled-licenses',
    generateBundle() {
      copyLicenses(this.getModuleIds());
    },
  };
  const primitives = resolve(primitivesDirectory).replaceAll('\\', '/');
  const output = await build(
    mergeConfig(browserLibrary(entries), {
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
  const files = new Map<string, string>();
  for (const chunk of output.output) {
    if (chunk.type === 'chunk' && chunk.isEntry) files.set(chunk.name, posix.join(root, chunk.fileName));
  }
  for (const name of Object.keys(entries)) {
    if (!files.has(name)) throw new Error('Missing browser entry: ' + name);
  }
  return { root, files };
}
