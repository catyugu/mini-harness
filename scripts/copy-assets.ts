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
import { dirname, join, posix } from 'node:path';
import { workspaceExport, workspacePackages } from './workspace.ts';

const require = createRequire(import.meta.url);
const workspace = workspacePackages();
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
writeFileSync(
  join(reactOutput, 'imports.json'),
  JSON.stringify(
    Object.fromEntries(
      Object.entries(reactEntries).map(([name, file]) => [name, '/vendor/react/' + file + '.js']),
    ),
  ),
);

const { target: markdown } = workspaceExport(workspace, '@mini-harness/ui-markdown');
const markdownVendor = posix.join(posix.dirname(markdown), 'vendor');
const vendorOutput = join('dist', markdownVendor);
mkdirSync(vendorOutput, { recursive: true });
copyFileSync(join(dirname(require.resolve('marked')), 'marked.esm.js'), join(vendorOutput, 'marked.js'));
copyFileSync(join(dirname(require.resolve('dompurify')), 'purify.es.mjs'), join(vendorOutput, 'purify.js'));
copyFileSync(join(dirname(require.resolve('marked')), '..', 'LICENSE'), join(vendorOutput, 'marked.LICENSE'));
copyFileSync(
  join(dirname(require.resolve('dompurify')), '..', 'LICENSE'),
  join(vendorOutput, 'purify.LICENSE'),
);

const katex = dirname(require.resolve('katex'));
await build({
  entryPoints: [join(katex, 'katex.mjs')],
  outfile: join(vendorOutput, 'katex.js'),
  format: 'esm',
  minify: true,
  legalComments: 'eof',
});
const mathStyles = readFileSync(join(katex, 'katex.min.css'), 'utf8').replace(
  /src:\s*url\(fonts\/([^)]*\.woff2)\)[^;}]*/g,
  'src:url(/' + markdownVendor + '/fonts/$1) format("woff2")',
);
writeFileSync(join(vendorOutput, 'katex.min.css'), mathStyles);
copyFileSync(join(katex, '..', 'LICENSE'), join(vendorOutput, 'katex.LICENSE'));
const fonts = join(vendorOutput, 'fonts');
mkdirSync(fonts, { recursive: true });
for (const font of readdirSync(join(katex, 'fonts'))) {
  if (font.endsWith('.woff2')) copyFileSync(join(katex, 'fonts', font), join(fonts, font));
}

const { target: conversation } = workspaceExport(
  workspace,
  '@mini-harness/client-conversation/plugin/conversation/client',
);
const editorEntry = join(dirname(conversation), 'editor-vendor.ts');
const editor = await build({
  entryPoints: [editorEntry],
  outfile: join('dist', editorEntry.replace(/\.tsx?$/, '.js')),
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  metafile: true,
});

const notices = join('dist', dirname(conversation), '..', 'vendor');
copyBundledLicenses(editor.metafile.inputs, notices);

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

// The same schemas validate Host and Client JSON boundaries without another dependency.
const contracts = await build({
  entryPoints: {
    typebox: 'typebox',
    value: 'typebox/value',
    'pi-model-schema': '@earendil-works/pi-ai/providers/model-schema',
    'pi-compat-schema': '@earendil-works/pi-ai/providers/compat-schema',
  },
  outdir: 'dist/vendor/typebox',
  bundle: true,
  splitting: true,
  platform: 'browser',
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  metafile: true,
});
copyBundledLicenses(contracts.metafile.inputs, 'dist/vendor/typebox');
