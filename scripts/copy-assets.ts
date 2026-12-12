import { build } from 'esbuild';
import { createRequire } from 'node:module';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { workspacePackages } from './workspace.ts';

function copyBundledLicenses(inputs: Record<string, unknown>, output: string) {
  mkdirSync(output, { recursive: true });
  const packages = new Set<string>();
  for (const path of Object.keys(inputs)) {
    if (!path.split(/[\\/]/).includes('node_modules')) continue;
    let directory = dirname(path);
    while (!existsSync(join(directory, 'package.json'))) directory = dirname(directory);
    packages.add(directory);
  }
  for (const directory of packages) {
    const { name } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    const license = readdirSync(directory).find((file) => /^licen[sc]e(?:\.|$)/i.test(file));
    let licensePath: string;
    if (license) licensePath = join(directory, license);
    else if (['@earendil-works/pi-ai', '@earendil-works/pi-schema'].includes(name))
      // Pi 1.6.0 omits the repository license from its package tarballs.
      // Source: https://github.com/earendil-works/pi/blob/v1.6.0/LICENSE
      licensePath = 'scripts/licenses/pi.LICENSE';
    else throw new Error('Missing license for bundled dependency: ' + name);
    const filename = name.replace(/[^a-zA-Z0-9-]/g, '-');
    copyFileSync(licensePath, join(output, filename + '.LICENSE'));
    const notices = join(directory, 'THIRD_PARTY_NOTICES');
    if (existsSync(notices)) cpSync(notices, join(output, filename + '.NOTICES'), { recursive: true });
  }
}

export async function copyAssets(workspace: ReturnType<typeof workspacePackages>) {
  const require = createRequire(import.meta.url);
  for (const { directory } of workspace.values()) {
    if (directory.startsWith('vendor/')) {
      for (const notice of ['LICENSE', 'README.md']) {
        const source = join(directory, notice);
        if (existsSync(source)) copyFileSync(source, join('dist', source));
      }
      continue;
    }
    const locale = join(directory, 'locale');
    if (existsSync(locale)) cpSync(locale, join('dist', locale), { recursive: true });
    for (const asset of readdirSync(join(directory, 'src'), { recursive: true, withFileTypes: true })) {
      if (!asset.isFile() || /\.tsx?$/.test(asset.name) || asset.name.endsWith('.module.css')) continue;
      const file = join(asset.parentPath, asset.name);
      const target = join('dist', file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file, target);
    }
  }

  const reactOutput = 'dist/vendor/react';
  const reactEntries = {
    react: 'react',
    'react/jsx-runtime': 'jsx-runtime',
    'react-dom/client': 'react-dom-client',
  };
  const react = await build({
    entryPoints: Object.entries(reactEntries).map(([module, out]) => ({ in: module, out })),
    plugins: [
      {
        name: 'react-entry-exports',
        setup({ onResolve, onLoad }) {
          onResolve({ filter: /^react(?:-dom)?(?:\/|$)/ }, ({ path, kind }) =>
            kind === 'entry-point' ? { path, namespace: 'react-entry' } : undefined,
          );
          onLoad({ filter: /.*/, namespace: 'react-entry' }, ({ path }) => {
            const names = Object.keys(require(path)).join(', ');
            return {
              resolveDir: process.cwd(),
              contents: `import runtime from ${JSON.stringify(path)};
                export default runtime;
                export const { ${names} } = runtime;`,
              loader: 'js',
            };
          });
        },
      },
    ],
    outdir: reactOutput,
    chunkNames: 'chunks/[name]-[hash]',
    bundle: true,
    splitting: true,
    platform: 'browser',
    format: 'esm',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'eof',
    metafile: true,
  });
  copyBundledLicenses(react.metafile.inputs, reactOutput);

  const libraries = {
    typebox: 'typebox',
    'typebox/value': 'typebox-value',
    '@earendil-works/pi-ai/providers/model-schema': 'pi-model-schema',
    '@earendil-works/pi-ai/providers/compat-schema': 'pi-compat-schema',
    marked: 'marked',
    katex: 'katex',
    '@codemirror/state': 'codemirror-state',
    '@codemirror/view': 'codemirror-view',
    '@codemirror/commands': 'codemirror-commands',
  };
  const browserOutput = 'dist/vendor/browser';
  const browser = await build({
    entryPoints: Object.entries(libraries).map(([module, out]) => ({ in: module, out })),
    outdir: browserOutput,
    chunkNames: 'chunks/[name]-[hash]',
    bundle: true,
    splitting: true,
    platform: 'browser',
    format: 'esm',
    minify: true,
    legalComments: 'eof',
    metafile: true,
  });
  copyBundledLicenses(browser.metafile.inputs, browserOutput);

  const katex = dirname(require.resolve('katex'));
  const math = 'vendor/katex/dist';
  const mathOutput = join('dist', math);
  mkdirSync(join(mathOutput, 'fonts'), { recursive: true });
  const mathStyles = readFileSync(join(katex, 'katex.min.css'), 'utf8').replace(
    /src:\s*url\(fonts\/([^)]*\.woff2)\)[^;}]*/g,
    'src:url(fonts/$1) format("woff2")',
  );
  writeFileSync(join(mathOutput, 'katex.min.css'), mathStyles);
  copyFileSync('scripts/licenses/KaTeX-fonts.OFL', join(mathOutput, 'KaTeX-fonts.OFL'));
  const assets: string[] = [];
  for (const font of readdirSync(join(katex, 'fonts'))) {
    if (!font.endsWith('.woff2')) continue;
    const file = math + '/fonts/' + font;
    copyFileSync(join(katex, 'fonts', font), join('dist', file));
    assets.push(file);
  }
  const imports = Object.fromEntries([
    ...Object.entries(reactEntries).map(
      ([module, file]) => [module, '/vendor/react/' + file + '.js'] as const,
    ),
    ...Object.entries(libraries).map(
      ([module, file]) => [module, '/vendor/browser/' + file + '.js'] as const,
    ),
  ]);
  return { imports, assets };
}
