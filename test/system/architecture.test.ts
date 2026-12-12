import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { moduleReferences } from '../../scripts/module-references.ts';
import { readManifest, workspaceExport, workspacePackages } from '../../scripts/workspace.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const packages = join(root, 'packages');
const vendor = join(root, 'vendor') + sep;
const prefix = '@mini-harness/';
const workspace = workspacePackages(root);
const features = [...workspace.values()].filter(({ directory }) => directory.startsWith('packages/'));
const clientLibraries = new Set([
  '@mini-harness/ui-runtime',
  '@mini-harness/ui-primitives',
  '@mini-harness/ui-slots',
  '@mini-harness/ui-renderer',
  '@mini-harness/ui-tool',
]);
const browserExternals = new Set([
  'typebox',
  'typebox/value',
  '@earendil-works/pi-ai/providers/model-schema',
  '@earendil-works/pi-ai/providers/compat-schema',
]);

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const { name } = entry;
    const path = join(directory, name);
    if (entry.isDirectory()) return name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function checkCycles(graph: Map<string, Set<string>>) {
  const visiting = new Set<string>();
  const checked = new Set<string>();
  function visit(name: string) {
    assert.ok(!visiting.has(name), 'Workspace dependency cycle: ' + [...visiting, name].join(' -> '));
    if (checked.has(name)) return;
    visiting.add(name);
    for (const dependency of graph.get(name) ?? []) visit(dependency);
    visiting.delete(name);
    checked.add(name);
  }
  for (const name of graph.keys()) visit(name);
}

function references(file: string) {
  return moduleReferences(
    ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
  );
}

function workspaceTarget(specifier: string, file: string) {
  const { owner, target } = workspaceExport(workspace, specifier);
  const directory = resolve(root, workspace.get(owner)!.directory);
  const absolute = resolve(root, target);
  assert.ok(absolute.startsWith(directory + sep) && existsSync(absolute), file + ' references ' + specifier);
  return { owner, target: absolute };
}

test('workspace boundaries include tests and build scripts', () => {
  const support = join(root, 'test', 'support') + sep;
  for (const [directory, owner] of [
    ...features.map(({ name, directory }) => [join(root, directory), name] as const),
    ...['test', 'scripts', 'bin'].map((name) => [join(root, name), ''] as const),
  ]) {
    for (const file of sources(directory)) {
      for (const {
        literal: { text: specifier },
      } of references(file)) {
        const reason = file + ' references ' + specifier;
        assert.ok(!/^(?:#|@\/|~\/)/.test(specifier), reason);
        if (isBuiltin(specifier)) assert.ok(specifier.startsWith('node:'), reason);
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(file), specifier);
          if (owner) {
            const isTest = relative(directory, file).split(sep)[0] === 'tests';
            assert.ok(target.startsWith(directory + sep) || (isTest && target.startsWith(support)), reason);
          } else {
            assert.ok(!target.startsWith(packages + sep) && !target.startsWith(vendor), reason);
          }
        } else if (specifier.startsWith(prefix)) {
          const dependency = workspaceTarget(specifier, file);
          assert.notEqual(dependency.owner, owner, reason);
        }
      }
    }
  }
});

function checkComponentBoundary(source: ts.SourceFile) {
  function componentName(node: ts.Node) {
    if (!ts.isFunctionLike(node)) return '';
    if ('name' in node && node.name && ts.isIdentifier(node.name) && /^[A-Z]/.test(node.name.text))
      return node.name.text;
    let expression: ts.Node = node;
    while (
      ts.isParenthesizedExpression(expression.parent) ||
      (ts.isCallExpression(expression.parent) &&
        ts.isIdentifier(expression.parent.expression) &&
        ['memo', 'forwardRef'].includes(expression.parent.expression.text) &&
        expression.parent.arguments[0] === expression)
    )
      expression = expression.parent;
    const parent = expression.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && /^[A-Z]/.test(parent.name.text))
      return parent.name.text;
    if (
      ts.isCallExpression(parent) &&
      ts.isPropertyAccessExpression(parent.expression) &&
      parent.expression.name.text === 'bind' &&
      parent.arguments[1] === expression
    )
      return '<bound View>';
    return '';
  }
  function inspect(node: ts.Node) {
    const name = componentName(node);
    if (name && ts.isFunctionLike(node) && 'body' in node && node.body) {
      function visit(child: ts.Node) {
        const reason = source.fileName + ' component ' + name;
        if (ts.isIdentifier(child) && child.text === 'Context' && ts.isTypeReferenceNode(child.parent))
          assert.fail(reason + ' receives a Cordis Context');
        if (ts.isPropertyAccessExpression(child)) {
          assert.ok(
            !['getSnapshot', 'subscribe'].includes(child.name.text),
            reason + ' reads an observable outside its injected hook',
          );
          assert.ok(
            !(ts.isIdentifier(child.expression) && child.expression.text === 'ctx'),
            reason + ' captures its Cordis Context',
          );
        }
        if (ts.isCallExpression(child) && ts.isIdentifier(child.expression))
          assert.ok(
            !['remoteCall', 'fetch', 'useSyncExternalStore'].includes(child.expression.text),
            reason + ' performs domain I/O or subscribes directly',
          );
        ts.forEachChild(child, visit);
      }
      for (const parameter of node.parameters) visit(parameter);
      visit(node.body);
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}

test('workspace dependencies are acyclic and browser imports are browser-safe', () => {
  const browserModules = new Map<string, string[]>();
  const browserFiles = new Set<string>();
  const browserRoots: string[] = [];
  const declared = new Map<string, Set<string>>();
  for (const manifest of features) {
    const { name } = manifest;
    const directory = join(root, manifest.directory);
    const actual = new Set<string>();
    const client = manifest.directory.startsWith('packages/client/');
    for (const file of sources(join(directory, 'src'))) {
      const imports: string[] = [];
      browserModules.set(file, imports);
      const segment = relative(directory, file).split(sep)[1];
      let area = segment;
      if (segment === 'index.ts') {
        if (client) area = 'browser';
        else if (
          [
            '@mini-harness/agent',
            '@mini-harness/input',
            '@mini-harness/questions',
            '@mini-harness/background',
            '@mini-harness/context-management',
            '@mini-harness/files',
            '@mini-harness/file-preview',
            '@mini-harness/plugins',
            '@mini-harness/settings',
            '@mini-harness/tool-policy',
            '@mini-harness/git-diff',
            '@mini-harness/skills',
            '@mini-harness/workspaces',
            '@mini-harness/approval',
            '@mini-harness/sending-mode',
            '@mini-harness/llm',
            '@mini-harness/models',
            '@mini-harness/subagents',
            '@mini-harness/terminal',
          ].includes(name)
        )
          area = 'shared';
      }
      const dependencies = manifest.dependencies ?? {};
      if (area === 'browser') {
        assert.ok(
          client || name === '@mini-harness/transport',
          'Browser implementation outside Client or Transport: ' + file,
        );
        if (name !== '@mini-harness/ui-renderer') {
          const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
          checkComponentBoundary(source);
          assert.ok(
            !references(file).some(
              ({ literal, typeOnly }) =>
                !typeOnly && literal.text === 'react' && /\buseSyncExternalStore\b/.test(source.text),
            ),
            file + ' must use a renderer-injected selector',
          );
        }
      }
      if (file.endsWith('.tsx')) {
        assert.equal(area, 'browser', file);
        assert.ok(dependencies.react, file + ' requires react/jsx-runtime');
      }
      if (area === 'browser' || area === 'shared') browserFiles.add(file.replace(/\.d\.ts$/, '.ts'));
      if ((area === 'browser' || area === 'shared') && !file.endsWith('.d.ts')) browserRoots.push(file);
      for (const {
        literal: { text: specifier },
        typeOnly,
      } of references(file)) {
        const reason = file + ' ' + (typeOnly ? 'references ' : 'loads ') + specifier;
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(file), specifier);
          assert.ok(target.startsWith(directory + sep), reason);
          if (name === '@mini-harness/transport') {
            const face = relative(directory, target).split(sep)[1];
            if (area === 'browser' || area === 'shared')
              assert.ok(face === 'shared' || face === area, reason);
            else assert.notEqual(face, 'browser', reason);
          }
          if (specifier.endsWith('.css')) {
            assert.equal(area, 'browser', reason);
            assert.ok(existsSync(join(root, 'dist', relative(root, target))), reason);
          } else if (!typeOnly) imports.push(target);
          continue;
        }
        if (specifier === '@catyugu/mini-harness/cordis' || specifier.startsWith('@codemirror/')) continue;
        if (/^react(?:-dom)?(?:\/|$)/.test(specifier)) {
          const dependency = specifier.startsWith('react-dom') ? 'react-dom' : 'react';
          assert.ok(dependencies[dependency], reason + ' without a declared dependency');
          assert.ok(typeOnly || area === 'browser', reason);
          if (!typeOnly)
            assert.match(specifier, /^(?:react(?:\/jsx-runtime)?|react-dom(?:\/client)?)$/, reason);
          continue;
        }
        if (name === '@mini-harness/transport' && (area === 'browser' || area === 'shared'))
          assert.ok(browserExternals.has(specifier), reason);
        if (!specifier.startsWith(prefix)) {
          if (!typeOnly) imports.push(specifier);
          continue;
        }
        const { owner, target } = workspaceTarget(specifier, file);
        if (owner === '@mini-harness/transport' && target.includes(sep + 'src' + sep + 'browser' + sep))
          assert.equal(area, 'browser', reason);
        assert.ok(
          client || !workspace.get(owner)!.directory.startsWith('packages/client/'),
          'Host depends on Client: ' + reason,
        );
        actual.add(owner);
        if (!typeOnly && workspace.get(owner)!.directory.startsWith('packages/'))
          assert.ok(!specifier.includes('/plugin/'), 'Feature bypasses plugin activation: ' + reason);
        if (!typeOnly && !client)
          assert.ok(
            !target.includes(sep + 'src' + sep + 'server' + sep),
            'Host Feature statically loads another Feature implementation: ' + reason,
          );
        if (
          !typeOnly &&
          client &&
          owner !== name &&
          workspace.get(owner)!.directory.startsWith('packages/client/')
        )
          assert.ok(clientLibraries.has(owner), 'Client Feature statically loads another Feature: ' + reason);
        if (!typeOnly && client && segment === 'metadata.ts')
          assert.ok(
            !workspace.get(owner)!.directory.startsWith('packages/client/'),
            'Host discovery metadata loads Client implementation: ' + reason,
          );
        if (!typeOnly) imports.push(target);
      }
    }
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(manifest.dependencies ?? {}).filter(
          ([name]) => !/^(?:react|react-dom|@types\/react|@types\/react-dom)$/.test(name),
        ),
      ),
      Object.fromEntries([...actual].map((owner) => [owner, 'workspace:*'])),
      name,
    );
    declared.set(name, actual);
  }

  const visited = new Set<string>();
  function checkBrowser(file: string, importer?: string) {
    if (browserExternals.has(file) || visited.has(file)) return;
    visited.add(file);
    if (importer) assert.ok(browserFiles.has(file), 'Browser module loads ' + file + ' from ' + importer);
    const imports = browserModules.get(file);
    if (!imports) {
      assert.ok(existsSync(file.replace(/\.ts$/, '.d.ts')), 'Missing browser module ' + file);
      return;
    }
    for (const target of imports) checkBrowser(target, file);
  }
  for (const file of browserRoots) checkBrowser(file);

  for (const { name, directory, dependencies } of workspace.values()) {
    if (directory.startsWith('vendor/'))
      declared.set(name, new Set(Object.keys(dependencies ?? {}).filter((key) => key.startsWith(prefix))));
  }
  checkCycles(declared);
  assert.ok(
    Object.keys(readManifest(join(root, 'package.json')).dependencies ?? {}).every(
      (name) => !name.startsWith(prefix),
    ),
  );
});

function nestedConditional(node: ts.Node): boolean {
  if (ts.isConditionalExpression(node)) return true;
  return (
    ts.forEachChild(node, (child) => {
      if (ts.isFunctionLike(node) && 'body' in node && child === node.body) return;
      if (ts.isPropertyDeclaration(node) && child === node.initializer) return;
      if (ts.isClassStaticBlockDeclaration(node)) return;
      return nestedConditional(child);
    }) ?? false
  );
}

function unknownType(node: ts.TypeNode): boolean {
  if (ts.isParenthesizedTypeNode(node)) return unknownType(node.type);
  return (
    node.kind === ts.SyntaxKind.UnknownKeyword || (ts.isUnionTypeNode(node) && node.types.some(unknownType))
  );
}

test('Core Guidelines reject nested conditionals and direct assertions to unknown', () => {
  const violations: string[] = [];
  for (const file of [
    ...['packages', 'bin', 'scripts', 'test', 'docs/examples'].flatMap((directory) =>
      sources(join(root, directory)),
    ),
    ...readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map(({ name }) => join(root, name)),
  ]) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      let rule: 'G.5' | 'unknown-cast' | undefined;
      if (
        ts.isConditionalExpression(node) &&
        [node.condition, node.whenTrue, node.whenFalse].some(nestedConditional)
      )
        rule = 'G.5';
      if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && unknownType(node.type))
        rule = 'unknown-cast';
      if (rule) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        violations.push(relative(root, file) + ':' + line + ': ' + rule);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(violations, [], 'Core Guidelines violations:\n' + violations.join('\n'));
});

function checkPublicIndex(source: ts.SourceFile) {
  const exported = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      assert.ok(
        statement.exportClause && ts.isNamedExports(statement.exportClause),
        source.fileName + ' must explicitly name public exports',
      );
      if (!statement.moduleSpecifier)
        for (const element of statement.exportClause.elements)
          exported.add((element.propertyName ?? element.name).text);
    }
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
      exported.add(statement.expression.text);
  }
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.isModuleDeclaration(statement) && ts.isStringLiteral(statement.name))
    )
      continue;
    if (
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    if (ts.isVariableStatement(statement)) {
      assert.ok(
        statement.declarationList.declarations.every(
          ({ name }) => ts.isIdentifier(name) && exported.has(name.text),
        ),
        source.fileName + ' defines private module state',
      );
      continue;
    }
    if (
      ts.isClassDeclaration(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement) ||
      ts.isModuleDeclaration(statement)
    ) {
      if (statement.name && ts.isIdentifier(statement.name) && exported.has(statement.name.text)) continue;
    }
    assert.fail(source.fileName + ' defines a private module declaration: ' + statement.getText(source));
  }
  function inspect(node: ts.Node) {
    assert.ok(!ts.isPrivateIdentifier(node), source.fileName + ' defines private members');
    if (ts.canHaveModifiers(node))
      assert.ok(
        !ts
          .getModifiers(node)
          ?.some(
            (modifier) =>
              modifier.kind === ts.SyntaxKind.PrivateKeyword ||
              modifier.kind === ts.SyntaxKind.ProtectedKeyword,
          ),
        source.fileName + ' defines private or protected members',
      );
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}

/** Report real import sites and installed/Loader references by public entry, not just export counts. */
function auditExports(context: import('node:test').TestContext) {
  const installed = readManifest(join(root, 'package.json')).name + '/';
  const imports = new Map<string, Record<string, string[]>>();
  const mentions = new Map<string, Set<string>>();
  const directories = ['packages', 'vendor', 'bin', 'scripts', 'test', 'docs', 'profiles'];
  for (const directory of directories) {
    for (const entry of readdirSync(join(root, directory), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:tsx?|md|ya?ml)$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const path = relative(root, file).split(sep).join('/');
      if (path.split('/').includes('node_modules')) continue;
      const text = readFileSync(file, 'utf8');
      for (const [specifier] of text.matchAll(
        /@(?:mini-harness|catyugu\/mini-harness)\/[\w-]+(?:\/[\w.-]+)*/g,
      )) {
        let files = mentions.get(specifier);
        if (!files) mentions.set(specifier, (files = new Set()));
        files.add(path);
      }
      if (!/\.tsx?$/.test(file)) continue;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      for (const { literal } of moduleReferences(source)) {
        const specifier = literal.text.startsWith('.') ? resolve(dirname(file), literal.text) : literal.text;
        if (!specifier.startsWith(prefix) && !specifier.startsWith(installed) && !specifier.startsWith(root))
          continue;
        const node = literal.parent;
        let names: string[] = [];
        if (ts.isImportDeclaration(node)) {
          const clause = node.importClause;
          if (clause?.name) names.push('default');
          if (clause?.namedBindings) {
            const bindings = clause.namedBindings;
            if (ts.isNamedImports(bindings))
              names.push(...bindings.elements.map((element) => (element.propertyName ?? element.name).text));
            else names.push('*');
          }
        } else if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause))
          names = node.exportClause.elements.map((element) => (element.propertyName ?? element.name).text);
        else if (ts.isLiteralTypeNode(node) && ts.isImportTypeNode(node.parent))
          names = [node.parent.qualifier?.getText(source).split('.')[0] ?? '*'];
        else if (ts.isCallExpression(node)) names = ['*'];
        let files = imports.get(specifier);
        if (!files) imports.set(specifier, (files = {}));
        files[path] = [...new Set([...(files[path] ?? []), ...(names.length ? names : ['<module>'])])].sort();
      }
    }
  }
  for (const { name, directory, exports: entries = {} } of features) {
    const targets = new Map<string, string[]>();
    const rows = Object.entries(entries).map(([key, target]) => {
      let symbols = targets.get(target);
      if (!symbols) {
        symbols = [];
        if (/\.tsx?$/.test(target)) {
          const file = join(root, directory, target);
          const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
          for (const statement of source.statements) {
            if (ts.isExportDeclaration(statement)) {
              const clause = statement.exportClause;
              if (clause && ts.isNamedExports(clause))
                symbols.push(...clause.elements.map(({ name }) => name.text));
              else if (clause && ts.isNamespaceExport(clause)) symbols.push(clause.name.text);
              else symbols.push('*');
            } else if (ts.isExportAssignment(statement)) symbols.push('default');
            else if (ts.canHaveModifiers(statement)) {
              const modifiers = ts.getModifiers(statement);
              if (!modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) continue;
              if (modifiers.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword))
                symbols.push('default');
              else if (ts.isVariableStatement(statement))
                symbols.push(
                  ...statement.declarationList.declarations.map(({ name }) => name.getText(source)),
                );
              else if (
                (ts.isClassDeclaration(statement) ||
                  ts.isFunctionDeclaration(statement) ||
                  ts.isInterfaceDeclaration(statement) ||
                  ts.isTypeAliasDeclaration(statement) ||
                  ts.isEnumDeclaration(statement) ||
                  ts.isModuleDeclaration(statement) ||
                  ts.isImportEqualsDeclaration(statement)) &&
                statement.name &&
                ts.isIdentifier(statement.name)
              )
                symbols.push(statement.name.text);
            }
          }
        }
        targets.set(target, symbols.sort());
      }
      let specifier = name + (key === '.' ? '' : key.slice(1));
      if (key.startsWith('./sdk/')) specifier = installed + key.slice(6);
      if (key.startsWith('./plugin/')) specifier = installed + 'plugins/' + key.slice(9);
      const logical = key.startsWith('./plugin/')
        ? specifier.replace(/\/(?:client|metadata)$/, '')
        : specifier;
      return {
        key,
        target,
        consumers: imports.get(specifier) ?? {},
        internal: imports.get(resolve(root, directory, target)) ?? {},
        references: [
          ...new Set([...(mentions.get(specifier) ?? []), ...(mentions.get(logical) ?? [])]),
        ].sort(),
      };
    });
    context.diagnostic(
      'Export inventory: ' + JSON.stringify({ name, symbols: Object.fromEntries(targets), entries: rows }),
    );
  }
}

test('public exports, capability ownership and architectural review signals', (context) => {
  const consumers = new Set<string>();
  const capabilities = new Map<
    string,
    { declares: Set<string>; provides: Set<string>; injects: Set<string>; optional: Set<string> }
  >();
  const reviews: {
    file: string;
    assertions: number;
    nullable: number;
    detached: number;
    catches: number;
    listeners: number;
    timers: number;
  }[] = [];
  let lines = 0;
  function capability(name: string) {
    let item = capabilities.get(name);
    if (!item) {
      item = { declares: new Set(), provides: new Set(), injects: new Set(), optional: new Set() };
      capabilities.set(name, item);
    }
    return item;
  }
  for (const file of [
    ...features.flatMap(({ directory }) => sources(join(root, directory, 'src'))),
    ...['bin', 'scripts'].flatMap((directory) => sources(join(root, directory))),
  ]) {
    const text = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const path = relative(root, file).split(sep).join('/');
    for (const { literal } of moduleReferences(source)) consumers.add(literal.text);
    if (!path.startsWith('packages/')) continue;
    if (path.endsWith('/index.ts') || path.endsWith('/index.tsx')) checkPublicIndex(source);
    lines += text.split('\n').length - 1;
    const review = {
      file: path,
      assertions: 0,
      nullable: 0,
      detached: 0,
      catches: 0,
      listeners: 0,
      timers: 0,
    };
    function dependencies(kind: 'inject' | 'provide', node: ts.Node | undefined) {
      if (!node || !ts.isArrayLiteralExpression(node)) return;
      for (const value of node.elements) {
        if (ts.isStringLiteral(value))
          capability(value.text)[kind === 'inject' ? 'injects' : 'provides'].add(path);
      }
    }
    function visit(node: ts.Node, functionDepth = 0) {
      if (ts.isFunctionLike(node)) functionDepth++;
      assert.ok(
        functionDepth || (!ts.isAwaitExpression(node) && !(ts.isForOfStatement(node) && node.awaitModifier)),
        path + ' initializes runtime work with module-scope await',
      );
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'root' &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Context'
      )
        assert.ok(path.startsWith('packages/plugins/plugin-api/'), path + ' bypasses its injected scope');
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'provide' &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      )
        capability(node.arguments[0].text).provides.add(path);
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'inject'
      )
        dependencies('inject', node.arguments[0]);
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'get' &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'ctx' &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      )
        capability(node.arguments[0].text).optional.add(path);
      if (ts.isInterfaceDeclaration(node) && node.name.text === 'Context') {
        let owner: ts.Node | undefined = node.parent;
        while (owner && !ts.isModuleDeclaration(owner)) owner = owner.parent;
        if (
          owner &&
          ts.isModuleDeclaration(owner) &&
          ts.isStringLiteral(owner.name) &&
          owner.name.text === '@catyugu/mini-harness/cordis'
        )
          for (const member of node.members) {
            if (member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)))
              capability(member.name.text).declares.add(path);
          }
      }
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        ['inject', 'provide'].includes(node.name.text) &&
        ts.isArrayLiteralExpression(node.initializer)
      ) {
        dependencies(node.name.text === 'inject' ? 'inject' : 'provide', node.initializer);
      }
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        ['inject', 'provide'].includes(node.name.text)
      )
        dependencies(node.name.text === 'inject' ? 'inject' : 'provide', node.initializer);
      if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node))
        review.assertions++;
      if (
        ts.isUnionTypeNode(node) &&
        node.types.some(
          (type) =>
            type.kind === ts.SyntaxKind.UndefinedKeyword ||
            (ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword),
        )
      )
        review.nullable++;
      if (ts.isVoidExpression(node)) review.detached++;
      if (ts.isCatchClause(node)) review.catches++;
      if (ts.isCallExpression(node)) {
        let name = '';
        if (ts.isPropertyAccessExpression(node.expression)) name = node.expression.name.text;
        else if (ts.isIdentifier(node.expression)) name = node.expression.text;
        if (['addEventListener', 'on', 'once', 'subscribe'].includes(name)) review.listeners++;
        if (['setTimeout', 'setInterval', 'requestAnimationFrame'].includes(name)) review.timers++;
      }
      ts.forEachChild(node, (child) => visit(child, functionDepth));
    }
    visit(source);
    if (
      review.assertions ||
      review.nullable ||
      review.detached ||
      review.catches ||
      review.listeners ||
      review.timers
    )
      reviews.push(review);
  }
  for (const { name, directory, exports: entries = {} } of workspace.values()) {
    assert.equal(entries['.'], './src/index.ts', name + ' root');
    assert.ok(existsSync(join(root, directory, 'src/index.ts')), name + ' root');
  }
  for (const { name, directory, exports: entries = {} } of features) {
    for (const file of sources(join(root, directory, 'src')))
      if (/[/\\]index\.tsx?$/.test(file)) assert.equal(file, join(root, directory, 'src/index.ts'));
    const loader = new Set(
      Object.entries(entries)
        .filter(([key]) => key.startsWith('./plugin/'))
        .map(([, value]) => value),
    );
    const published = new Set(
      Object.entries(entries)
        .filter(([key]) => key.startsWith('./sdk/'))
        .map(([, value]) => value),
    );
    const ordinary = new Set<string>();
    for (const [key, target] of Object.entries(entries)) {
      const file = resolve(root, directory, target);
      assert.ok(
        file.startsWith(resolve(root, directory) + sep) && existsSync(file),
        name + key + ' has no owned implementation',
      );
      if (key.startsWith('./plugin/') || key.startsWith('./locale/') || key.startsWith('./sdk/')) continue;
      assert.doesNotMatch(key, /^\.\/(?:browser|shared|server)(?:\/|$)/, name + key);
      assert.ok(!ordinary.has(target), name + key + ' duplicates an ordinary export target');
      ordinary.add(target);
      const specifier = name + (key === '.' ? '' : key.slice(1));
      assert.ok(
        consumers.has(specifier) || published.has(target) || (key === '.' && loader.has(target)),
        specifier + ' is unused or exported only for tests',
      );
    }
  }
  auditExports(context);
  for (const [name, { declares }] of capabilities)
    assert.ok(
      declares.size <= 1,
      'Capability contract has multiple owners: ' + name + ': ' + [...declares].join(', '),
    );
  const graph = Object.fromEntries(
    [...capabilities]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => [
        name,
        {
          declares: [...item.declares].sort(),
          provides: [...item.provides].sort(),
          injects: [...item.injects].sort(),
          optional: [...item.optional].sort(),
        },
      ]),
  );
  context.diagnostic(
    'Capability graph (static declarations; scoped replacements remain valid): ' + JSON.stringify(graph),
  );
  context.diagnostic('Review signals, not lint violations: ' + JSON.stringify(reviews));
  context.diagnostic(
    'Complexity: ' +
      JSON.stringify({
        productionLines: lines,
        exports: features.reduce((sum, item) => sum + Object.keys(item.exports ?? {}).length, 0),
        dependencyEdges: features.reduce(
          (sum, item) =>
            sum + Object.keys(item.dependencies ?? {}).filter((name) => name.startsWith(prefix)).length,
          0,
        ),
      }),
  );
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const base = git('rev-parse', '--verify', process.env.ARCHITECTURE_BASE ?? 'HEAD^');
  if (base.status !== 0) {
    context.diagnostic(
      'Complexity delta unavailable without a parent; set ARCHITECTURE_BASE to a local review base.',
    );
    return;
  }
  const revision = base.stdout.trim();
  const diff = git('diff', '--numstat', '--no-renames', revision, '--', 'packages/');
  assert.equal(diff.status, 0, diff.stderr);
  let added = 0,
    removed = 0,
    exports = 0,
    edges = 0;
  for (const row of diff.stdout.trim().split('\n')) {
    const [plus, minus, path] = row.split('\t');
    if (!path) continue;
    if (/\/src\/.*\.tsx?$/.test(path)) {
      added += Number(plus);
      removed += Number(minus);
    }
    if (!path.endsWith('/package.json')) continue;
    const previous = git('show', revision + ':' + path);
    const before = previous.status === 0 ? JSON.parse(previous.stdout) : {};
    const after = existsSync(join(root, path)) ? readManifest(join(root, path)) : undefined;
    exports += Object.keys(after?.exports ?? {}).length - Object.keys(before.exports ?? {}).length;
    edges +=
      Object.keys(after?.dependencies ?? {}).filter((name) => name.startsWith(prefix)).length -
      Object.keys(before.dependencies ?? {}).filter((name) => name.startsWith(prefix)).length;
  }
  context.diagnostic(
    'Complexity delta against ' +
      revision +
      ': ' +
      JSON.stringify({ added, removed, net: added - removed, exports, dependencyEdges: edges }),
  );
});
