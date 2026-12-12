import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { workspaceExport, workspacePackages } from './workspace.ts';

export async function resolveImports() {
  const prefix = '@mini-harness/';
  const cordis = '@catyugu/mini-harness/cordis';
  const workspace = workspacePackages();
  const modules = new Map<string, { styles: string[]; imports: string[] }>();
  const cssModules = new Set<string>();

  function rewrite(file: string) {
    const original = readFileSync(file, 'utf8');
    const declaration = file.endsWith('.d.ts');
    const output = declaration ? 'dist/types' : 'dist';
    const ast = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true);
    const edits: { from: number; to: number; value: string }[] = [];
    const styles: string[] = [];
    const imports: string[] = [];
    for (const { literal, typeOnly } of moduleReferences(ast)) {
      if (literal.text.endsWith('.css')) {
        const statement = literal.parent;
        const module = literal.text.endsWith('.module.css');
        if (
          !ts.isImportDeclaration(statement) ||
          Boolean(statement.importClause) !== module ||
          (module && !literal.text.startsWith('.'))
        )
          throw new Error('Invalid browser stylesheet import: ' + file);
        if (!declaration) {
          const style = literal.text.startsWith('.')
            ? relative(resolve(output), resolve(dirname(file), literal.text))
                .split(sep)
                .join('/')
            : 'vendor/' + literal.text;
          styles.push(style);
          if (module) {
            cssModules.add(style);
            edits.push({
              from: literal.getStart(ast),
              to: literal.end,
              value: JSON.stringify(literal.text.replace(/\.css$/, '.js')),
            });
            continue;
          }
        }
        edits.push({ from: statement.getFullStart(), to: statement.end, value: '' });
        continue;
      }
      if (!declaration && !typeOnly && literal.text.startsWith('.') && /\.(?:js|tsx?)$/.test(literal.text))
        imports.push(resolve(dirname(file), literal.text.replace(/\.tsx?$/, '.js')));
      if (literal.text.startsWith('.') && /\.tsx?$/.test(literal.text)) {
        edits.push({
          from: literal.getStart(ast),
          to: literal.end,
          value: JSON.stringify(literal.text.replace(/\.tsx?$/, '.js')),
        });
        continue;
      }
      if (literal.text !== cordis && !literal.text.startsWith(prefix)) continue;
      const { target: source } = workspaceExport(
        workspace,
        literal.text === cordis ? '@mini-harness/cordis-runtime' : literal.text,
      );
      const target = resolve(output, source.replace(/\.tsx?$/, '.js'));
      const emitted = declaration ? target.replace(/\.js$/, '.d.ts') : target;
      if (!existsSync(emitted)) throw new Error('Missing build output ' + emitted);
      const path = relative(dirname(file), target).split(sep).join('/');
      edits.push({
        from: literal.getStart(ast),
        to: literal.end,
        value: JSON.stringify(path.startsWith('.') ? path : './' + path),
      });
    }
    let content = original;
    for (const { from, to, value } of edits.reverse())
      content = content.slice(0, from) + value + content.slice(to);
    if (edits.length) writeFileSync(file, content);
    if (!declaration) modules.set(file, { styles, imports });
  }

  function emit(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) emit(path);
      else if (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts')) rewrite(path);
    }
  }
  emit('dist');

  const entryStyles: Record<string, string[]> = {};
  // Each Client Entry owns its local stylesheet imports.
  for (const { directory, exports } of workspace.values()) {
    for (const [name, target] of Object.entries(exports ?? {})) {
      if (!name.startsWith('./plugin/') || !name.endsWith('/client')) continue;
      const entry = resolve('dist', directory, target.replace(/\.tsx?$/, '.js'));
      const visited = new Set<string>();
      const styles = new Set<string>();
      function visit(file: string) {
        if (visited.has(file)) return;
        visited.add(file);
        const module = modules.get(file);
        if (!module) return;
        for (const style of module.styles) styles.add(style);
        for (const dependency of module.imports) visit(dependency);
      }
      visit(entry);
      entryStyles[relative(resolve('dist'), entry).split(sep).join('/')] = [...styles];
    }
  }

  // Compile CSS Modules together so class names are unique across the client.
  if (cssModules.size)
    await build({
      entryPoints: [...cssModules].map((file) => ({ in: file, out: file.slice(0, -4) })),
      outdir: 'dist',
      format: 'esm',
      bundle: true,
      loader: { '.css': 'local-css' },
      plugins: [
        {
          name: 'css-module-entry',
          setup({ onResolve, onLoad }) {
            onResolve({ filter: /\.module\.css$/ }, ({ path, kind }) =>
              kind === 'entry-point' ? { path: resolve(path), namespace: 'css-module-entry' } : undefined,
            );
            onLoad({ filter: /.*/, namespace: 'css-module-entry' }, ({ path }) => ({
              contents:
                'import * as classes from ' +
                JSON.stringify('./' + basename(path)) +
                '; export default classes;',
              resolveDir: dirname(path),
              loader: 'js',
            }));
          },
        },
      ],
    });
  return entryStyles;
}
