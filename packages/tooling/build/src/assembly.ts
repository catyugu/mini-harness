import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { installedAddress, workspaceExport, type workspacePackages } from './workspace.ts';

export { moduleReferences } from './module-references.ts';
export { installedAddress, readManifest, workspaceExport, workspacePackages } from './workspace.ts';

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
    const augmentations = new Set<string>();
    for (const { literal } of moduleReferences(ast).reverse()) {
      const parts = literal.text.split('/');
      const packageLength = literal.text.startsWith('@') ? 2 : 1;
      const owner = parts.slice(0, packageLength).join('/');
      let specifier = literal.text;
      if (workspace.has(owner)) {
        workspaceExport(workspace, literal.text);
        const key = '.' + literal.text.slice(owner.length);
        specifier = packageName + installedAddress(owner, key).slice(1);
      } else if (literal.text.startsWith('.') && /\.tsx?$/.test(literal.text)) {
        specifier = literal.text.replace(/\.tsx?$/, '.js');
      }
      if (
        ast.isDeclarationFile &&
        ts.isModuleDeclaration(literal.parent) &&
        specifier.startsWith(packageName + '/')
      ) {
        augmentations.add(specifier);
      }
      if (specifier !== literal.text)
        content =
          content.slice(0, literal.getStart(ast)) + JSON.stringify(specifier) + content.slice(literal.end);
    }
    // Load the public module before augmenting it, even when the emitter elided its type-only import.
    // Otherwise a star re-export can acquire a separate interface when the augmentation is loaded first.
    if (augmentations.size)
      content =
        [...augmentations]
          .map((specifier) => 'import type {} from ' + JSON.stringify(specifier) + ';\n')
          .join('') + content;
    if (content !== original) writeFileSync(file, content);
  }
}
