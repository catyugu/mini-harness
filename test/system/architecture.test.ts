import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

test('workspace dependencies are acyclic and browser imports are browser-safe', () => {
  const browserModules = new Map<string, string[]>();
  const browserFiles = new Set<string>();
  const browserRoots: string[] = [];
  const declared = new Map<string, Set<string>>();
  for (const manifest of features) {
    const { name } = manifest;
    const directory = join(root, manifest.directory);
    const actual = new Set<string>();
    for (const file of sources(join(directory, 'src'))) {
      const imports: string[] = [];
      browserModules.set(file, imports);
      const area = relative(directory, file).split(sep)[1];
      const dependencies = manifest.dependencies ?? {};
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
          if (!typeOnly) imports.push(target);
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
        actual.add(owner);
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
    if (visited.has(file)) return;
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

test('Core Guidelines reject new nested conditionals and direct assertions to unknown', () => {
  const baseline: string[] = JSON.parse(
    readFileSync(join(root, 'test/system/core-guidelines.baseline.json'), 'utf8'),
  );
  const remaining = [...baseline];
  const unexpected: string[] = [];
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
        const tokens: (number | string)[] = [];
        const collect = (child: ts.Node) => {
          if (ts.isJSDoc(child)) return;
          if (ts.isToken(child)) {
            tokens.push(child.kind);
            if (rule === 'unknown-cast') tokens.push(child.getText(source));
          } else child.getChildren(source).forEach(collect);
        };
        collect(node);
        const fingerprint = createHash('sha256').update(JSON.stringify(tokens)).digest('hex');
        const key = relative(root, file).split(sep).join('/') + ':' + rule + ':' + fingerprint;
        const index = remaining.indexOf(key);
        if (index < 0) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          unexpected.push(key + ' (line ' + line + ')');
        } else remaining.splice(index, 1);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.ok(
    !unexpected.length && !remaining.length,
    [
      'New violations (fix the code):',
      ...unexpected,
      'Stale allowances (delete the entries):',
      ...remaining,
    ].join('\n'),
  );
});
