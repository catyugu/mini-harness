import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const require = createRequire(import.meta.url);
for (const { name, parentPath } of readdirSync('packages', { withFileTypes: true })) {
  const source = join(parentPath, name, 'src');
  for (const asset of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!asset.isFile() || asset.name.endsWith('.ts')) continue;
    const file = join(asset.parentPath, asset.name);
    const target = join('dist/packages', name, 'src', relative(source, file));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
}

const primitivesVendor = 'packages/ui-primitives/src/browser/vendor';
const vendorOutput = join('dist', primitivesVendor);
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
  'src:url(/' + primitivesVendor + '/fonts/$1) format("woff2")',
);
writeFileSync(join(vendorOutput, 'katex.min.css'), mathStyles);
copyFileSync(join(katex, '..', 'LICENSE'), join(vendorOutput, 'katex.LICENSE'));
const fonts = join(vendorOutput, 'fonts');
mkdirSync(fonts, { recursive: true });
for (const font of readdirSync(join(katex, 'fonts'))) {
  if (font.endsWith('.woff2')) copyFileSync(join(katex, 'fonts', font), join(fonts, font));
}

for (const owner of readdirSync('vendor', { withFileTypes: true })) {
  if (!owner.isDirectory()) continue;
  for (const notice of ['LICENSE', 'README.md']) {
    const source = join('vendor', owner.name, notice);
    if (existsSync(source)) copyFileSync(source, join('dist/vendor', owner.name, notice));
  }
}

const editor = await build({
  entryPoints: ['packages/conversation/src/browser/conversation/editor-vendor.ts'],
  outfile: 'dist/packages/conversation/src/browser/conversation/editor-vendor.js',
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  metafile: true,
});

const notices = 'dist/packages/conversation/src/browser/vendor';
mkdirSync(notices, { recursive: true });
for (const path of Object.keys(editor.metafile.inputs)) {
  if (!path.split(/[\\/]/).includes('node_modules')) continue;
  let directory = dirname(path);
  while (!existsSync(join(directory, 'package.json'))) directory = dirname(directory);
  const { name } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const license = readdirSync(directory).find((file) => /^licen[sc]e(?:\.|$)/i.test(file));
  if (!license) throw new Error('Missing license for bundled dependency: ' + name);
  copyFileSync(join(directory, license), join(notices, name.replace(/[^a-zA-Z0-9-]/g, '-') + '.LICENSE'));
}

// Examples are TypeScript sources; only compiled copies are loaded by integration tests.
for (const example of readdirSync('docs/examples', { withFileTypes: true })) {
  if (!example.isDirectory() || example.name === 'task-notes') continue;
  const manifest = join('docs/examples', example.name, 'plugin.json');
  if (!existsSync(manifest)) continue;
  const directory = join('dist/docs/examples', example.name);
  mkdirSync(directory, { recursive: true });
  copyFileSync(manifest, join(directory, 'plugin.json'));
}
