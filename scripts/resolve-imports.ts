import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { workspaceExport, type workspacePackages } from './workspace.ts';

export function resolveImports(workspace: ReturnType<typeof workspacePackages>) {
  const prefix = '@mini-harness/';
  const cordis = '@catyugu/mini-harness/cordis';
  function rewrite(file: string) {
    const original = readFileSync(file, 'utf8');
    const declaration = file.endsWith('.d.ts');
    const output = declaration ? 'dist/types' : 'dist';
    const ast = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true);
    const edits: { from: number; to: number; value: string }[] = [];
    for (const { literal } of moduleReferences(ast)) {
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
  }

  for (const entry of readdirSync('dist', { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts')))
      rewrite(resolve(entry.parentPath, entry.name));
  }
}
