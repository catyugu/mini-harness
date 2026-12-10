import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
  '@mini-harness/ui-components',
  '@mini-harness/ui-slots',
  '@mini-harness/ui-markdown',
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
      const area = relative(directory, file).split(sep)[1];
      const dependencies = manifest.dependencies ?? {};
      if (area === 'browser') {
        assert.ok(client, 'Browser implementation outside Client: ' + file);
        if (name !== '@mini-harness/ui-slots') {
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
      if (area === 'browser' && !file.endsWith('.d.ts')) browserRoots.push(file);
      for (const {
        literal: { text: specifier },
        typeOnly,
      } of references(file)) {
        const reason = file + ' ' + (typeOnly ? 'references ' : 'loads ') + specifier;
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(file), specifier);
          assert.ok(target.startsWith(directory + sep), reason);
          if (specifier.endsWith('.css')) {
            assert.equal(area, 'browser', reason);
            assert.ok(existsSync(join(root, 'dist', relative(root, target))), reason);
          } else if (!typeOnly) imports.push(target);
          continue;
        }
        if (specifier === 'mini-harness/cordis' || specifier.startsWith('@codemirror/')) continue;
        if (/^react(?:-dom)?(?:\/|$)/.test(specifier)) {
          const dependency = specifier.startsWith('react-dom') ? 'react-dom' : 'react';
          assert.ok(dependencies[dependency], reason + ' without a declared dependency');
          assert.ok(typeOnly || area === 'browser', reason);
          if (!typeOnly)
            assert.match(specifier, /^(?:react(?:\/jsx-runtime)?|react-dom(?:\/client)?)$/, reason);
          continue;
        }
        if (!specifier.startsWith(prefix)) {
          if (!typeOnly) imports.push(specifier);
          continue;
        }
        const { owner, target } = workspaceTarget(specifier, file);
        assert.ok(
          client || !workspace.get(owner)!.directory.startsWith('packages/client/'),
          'Host depends on Client: ' + reason,
        );
        actual.add(owner);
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
