import ts from 'typescript';

export function moduleReferences(source: ts.SourceFile) {
  const imports: { literal: ts.StringLiteral }[] = [];
  function visit(node: ts.Node) {
    let literal: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      literal = node.moduleSpecifier;
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal = node.argument.literal;
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      literal = node.name;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      literal = node.arguments[0];
    }
    if (literal && ts.isStringLiteral(literal)) imports.push({ literal });
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}
