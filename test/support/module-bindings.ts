import ts from 'typescript';
import { moduleReferences } from '@mini-harness/package-assembly';

/** Reject first-party empty bindings without changing how third-party modules are assembled. */
export function firstPartyReferences(source: ts.SourceFile) {
  const references = moduleReferences(source);
  for (const literal of references) {
    const node = literal.parent;
    const bindings = ts.isImportDeclaration(node)
      ? !node.importClause?.name && node.importClause?.namedBindings
      : ts.isExportDeclaration(node)
        ? node.exportClause
        : undefined;
    if (bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) && !bindings.elements.length)
      throw new Error(source.fileName + ': empty module binding: ' + literal.getText(source));
  }
  return references;
}
