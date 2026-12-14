import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { installedAddress, type workspacePackages } from './workspace.ts';

export { moduleReferences } from './module-references.ts';
export {
  entryTarget,
  installedAddress,
  readManifest,
  workspacePackages,
  type WorkspaceEntry,
} from './workspace.ts';

/** Rewrite workspace imports in TypeScript output to the final package's self-references. */
export function resolveImports(
  output: string,
  packageName: string,
  workspace: ReturnType<typeof workspacePackages>,
) {
  for (const entry of readdirSync(output, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:d\.ts|js)$/.test(entry.name)) continue;
    const file = resolve(entry.parentPath, entry.name);
    const original = readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, true);
    let content = original;
    for (const literal of moduleReferences(ast).reverse()) {
      const parts = literal.text.split('/');
      const packageLength = literal.text.startsWith('@') ? 2 : 1;
      const owner = parts.slice(0, packageLength).join('/');
      let specifier: string;
      if (workspace.has(owner)) {
        const subpath = parts.slice(packageLength);
        const key = subpath.length ? './' + subpath.join('/') : '.';
        if (!workspace.get(owner)?.exports?.[key])
          throw new Error('Missing workspace export: ' + literal.text);
        specifier = packageName + installedAddress(owner, key).slice(1);
      } else if (file.endsWith('.d.ts') && literal.text.startsWith('.') && /\.tsx?$/.test(literal.text)) {
        // TypeScript rewrites JavaScript imports but preserves declaration specifiers.
        specifier = literal.text.replace(/\.tsx?$/, '.js');
      } else continue;
      content =
        content.slice(0, literal.getStart(ast)) + JSON.stringify(specifier) + content.slice(literal.end);
    }
    if (content !== original) writeFileSync(file, content);
  }
}
