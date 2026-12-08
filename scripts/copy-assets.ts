import { build, type Metafile } from 'esbuild';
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
    if (!asset.isFile() || /\.tsx?$/.test(asset.name)) continue;
    const file = join(asset.parentPath, asset.name);
    const target = join('dist', file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
}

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

const { target: conversation } = workspaceExport(workspace, '@mini-harness/conversation/plugin/conversation');
const editorEntry = join(dirname(conversation), 'editor-vendor.ts');
const editor = await build({
  entryPoints: [editorEntry],
  outfile: join('dist', editorEntry.replace(/\.ts$/, '.js')),
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  metafile: true,
});

function copyNotices(metafile: Metafile, notices: string) {
  mkdirSync(notices, { recursive: true });
  for (const path of Object.keys(metafile.inputs)) {
    if (!path.split(/[\\/]/).includes('node_modules')) continue;
    let directory = dirname(path);
    while (!existsSync(join(directory, 'package.json'))) directory = dirname(directory);
    const { name } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    const license = readdirSync(directory).find((file) => /^licen[sc]e(?:\.|$)/i.test(file));
    if (!license) throw new Error('Missing license for bundled dependency: ' + name);
    copyFileSync(join(directory, license), join(notices, name.replace(/[^a-zA-Z0-9-]/g, '-') + '.LICENSE'));
  }
}

copyNotices(editor.metafile, join('dist', dirname(conversation), '..', 'vendor'));

const reactSource = join(
  workspace.get('@mini-harness/ui-runtime')!.directory,
  'src',
  'browser',
  'vendor',
  'react',
);
const reactOutput = join('dist', reactSource);
const react = await build({
  entryPoints: ['react', 'react-dom', 'react-dom-client', 'jsx-runtime'].map((name) =>
    join(reactSource, name + '.ts'),
  ),
  outdir: reactOutput,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  legalComments: 'eof',
  metafile: true,
});
copyNotices(react.metafile, reactOutput);
