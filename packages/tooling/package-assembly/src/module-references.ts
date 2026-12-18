import ts from 'typescript';

export function moduleReferences(source: ts.SourceFile, policy?: 'first-party') {
  const imports: ts.StringLiteral[] = [];
  function visit(node: ts.Node) {
    let literal: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      literal = node.moduleSpecifier;
      const bindings = ts.isExportDeclaration(node)
        ? node.exportClause
        : !node.importClause?.name && node.importClause?.namedBindings;
      if (
        policy === 'first-party' &&
        literal &&
        bindings &&
        (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
        !bindings.elements.length
      )
        throw new Error(source.fileName + ': empty module binding: ' + literal.getText(source));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal = node.argument.literal;
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      literal = node.name;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      literal = node.arguments[0];
    }
    if (literal && ts.isStringLiteral(literal)) imports.push(literal);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}
