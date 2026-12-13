import { build } from 'esbuild';
import { createRequire } from 'node:module';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import { installedAddress, workspaceExport, type workspacePackages } from './workspace.ts';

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

const runtimeExports = ['react', 'react/jsx-runtime', 'react-dom/client'];

export async function buildBrowser(workspace: ReturnType<typeof workspacePackages>, packageName: string) {
  const require = createRequire(import.meta.url);
  const directory = workspace.get('@mini-harness/web-server')!.directory;
  const root = posix.join('dist', directory, 'bundles');
  const boot = workspaceExport(workspace, '@mini-harness/ui-runtime/boot').target;
  const entryPoints = [{ in: boot, out: 'boot' }];
  const clients = new Map<string, string>();
  const publicModules = new Map<string, string>();
  const hostEntries = new Set<string>();
  for (const { name: owner, directory, exports = {} } of workspace.values()) {
    for (const [key, value] of Object.entries(exports)) {
      if (typeof value !== 'string') {
        const source = posix.join(directory, value.browser);
        const address = installedAddress(owner, key);
        if (publicModules.has(source)) throw new Error('Duplicate browser module: ' + source);
        publicModules.set(source, packageName + address.slice(1));
        entryPoints.push({ in: source, out: 'modules/' + address.slice(2) });
      } else if (key.startsWith('./plugin/')) {
        const source = posix.join(directory, value);
        if (key.endsWith('/client')) {
          const name = key.slice('./plugin/'.length, -'/client'.length);
          clients.set(source, './plugins/' + name + '/client');
          entryPoints.push({ in: source, out: 'entries/' + name });
        } else hostEntries.add(source);
      }
    }
  }

  const { metafile } = await build({
    entryPoints: [
      ...entryPoints,
      ...runtimeExports.map((specifier) => ({ in: specifier, out: 'modules/' + specifier })),
    ],
    outdir: root,
    entryNames: '[dir]/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',
    chunkNames: 'chunks/[hash]',
    bundle: true,
    splitting: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    legalComments: 'eof',
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' },
    metafile: true,
    plugins: [
      {
        name: 'browser-exports',
        setup({ onResolve, onLoad }) {
          // The public React ABI must include named exports from its CommonJS packages.
          onResolve({ filter: /^react(?:-dom)?(?:\/|$)/ }, ({ path, kind }) => {
            if (kind === 'entry-point') return { path, namespace: 'runtime' };
          });
          onLoad({ filter: /.*/, namespace: 'runtime' }, ({ path }) => ({
            contents: `import runtime from ${JSON.stringify(path)};
            export default runtime;
            export const { ${Object.keys(require(path)).join(', ')} } = runtime;`,
            resolveDir: process.cwd(),
          }));
          // The supported browser baseline reads WOFF2. Keep other font formats when a WOFF2
          // source for the same font is unavailable.
          onLoad({ filter: /\.min\.css$/ }, ({ path }) => {
            const source = readFileSync(path, 'utf8');
            const fontSources =
              /(url\(([^(),;]+)\.woff2\)\s*format\(["']woff2["']\))((?:,\s*url\(\2\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\))+)/g;
            const contents = source.replace(fontSources, '$1');
            if (contents !== source) return { contents, loader: 'css', resolveDir: dirname(path) };
          });
          onResolve(
            { filter: /^(?:@mini-harness\/|@catyugu\/mini-harness\/|\.)/ },
            ({ path, importer, kind }) => {
              if (kind === 'entry-point') return;
              if (path.startsWith('.')) {
                const source = posix.normalize(
                  posix.join(posix.dirname(importer.replaceAll('\\', '/')), path),
                );
                const name = publicModules.get(posix.relative(process.cwd().replaceAll('\\', '/'), source));
                if (name) return { path: name, external: true };
                return;
              }
              const specifier = path.startsWith(packageName + '/')
                ? '@mini-harness/' + path.slice(packageName.length + 1)
                : path;
              const { target } = workspaceExport(workspace, specifier, 'browser');
              const name = publicModules.get(target);
              return name ? { path: name, external: true } : { path: resolve(target) };
            },
          );
        },
      },
    ],
  });

  for (const input of Object.keys(metafile.inputs)) {
    if (
      hostEntries.has(input) ||
      (/\/(?:tests|server)\//.test(input) && /^(?:packages|vendor)\//.test(input))
    )
      throw new Error('Host or test module in the browser build: ' + input);
  }

  const publicUrl = (path: string) => posix.relative(root, path);
  const entries = new Map<string, string>();
  const imports: Record<string, string> = {};
  const styles: string[] = [];
  const sheets = new Map<string, string>();
  const cssUrl = (file: string) => {
    const content = readFileSync(file, 'utf8');
    const same = sheets.get(content);
    if (same) return same;
    const url = publicUrl(file);
    sheets.set(content, url);
    return url;
  };
  let bootUrl = '';
  for (const [file, output] of Object.entries(metafile.outputs)) {
    const source = output.entryPoint;
    if (!source) continue;
    if (source === boot) {
      bootUrl = publicUrl(file);
      continue;
    }
    const client = clients.get(source);
    const name =
      publicModules.get(source) ??
      (source.startsWith('runtime:') ? source.slice('runtime:'.length) : undefined);
    if (client) {
      const descriptor = posix.join(root, 'entry-' + posix.basename(file, '.js') + '.json');
      writeFileSync(
        descriptor,
        JSON.stringify({
          module: publicUrl(file),
          styles: output.cssBundle ? [cssUrl(output.cssBundle)] : [],
        }),
        { flag: 'wx' },
      );
      entries.set(client, descriptor.slice('dist/'.length));
    } else if (name && output.exports.length) {
      imports[name] = publicUrl(file);
      if (output.cssBundle) styles.push(cssUrl(output.cssBundle));
    } else if (name && !output.imports.length && !output.cssBundle) rmSync(file);
    else throw new Error('Unexpected browser entry: ' + source);
  }
  if (!bootUrl || entries.size !== clients.size) throw new Error('Missing generated browser entry');
  for (const file of Object.keys(metafile.outputs)) {
    if (extname(file) === '.css' && ![...sheets.values()].includes(publicUrl(file))) rmSync(file);
  }

  const publicRoot = posix.join('dist', directory, 'public');
  mkdirSync(publicRoot, { recursive: true });
  for (const { directory } of workspace.values()) {
    const resources = join(directory, 'public');
    if (!existsSync(resources)) continue;
    for (const name of readdirSync(resources))
      cpSync(join(resources, name), join(publicRoot, name), {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
  }
  copyBundledLicenses(metafile.inputs, 'dist/browser-licenses');
  copyFileSync('scripts/licenses/KaTeX-fonts.OFL', 'dist/browser-licenses/KaTeX-fonts.OFL');
  writeFileSync(
    posix.join(root, 'browser-assets.json'),
    JSON.stringify({
      boot: bootUrl,
      styles,
      imports,
    }),
  );
  return { root: root.slice('dist/'.length), clients: entries, imports };
}
