import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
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

test('workspace packages use declared public dependencies without cycles', () => {
  const graph = new Map<string, Set<string>>();
  const pluginTargets = new Set(
    features.flatMap(({ directory, exports: entries = {} }) =>
      Object.entries(entries)
        .filter(([key]) => key.startsWith('./plugin/'))
        .map(([, target]) => resolve(root, directory, typeof target === 'string' ? target : target.default)),
    ),
  );
  const support = join(root, 'test', 'support') + sep;
  for (const manifest of workspace.values()) {
    const dependencies = new Set(
      Object.keys(manifest.dependencies ?? {}).filter((name) => name.startsWith(prefix)),
    );
    graph.set(manifest.name, dependencies);
    if (manifest.directory.startsWith('vendor/')) continue;
    const directory = join(root, manifest.directory);
    const actual = new Set<string>();
    for (const folder of ['src', 'tests']) {
      const path = join(directory, folder);
      if (!existsSync(path)) continue;
      for (const file of sources(path)) {
        const client =
          manifest.directory.startsWith('packages/client/') ||
          file.startsWith(join(directory, 'src', 'browser') + sep);
        for (const { literal, typeOnly } of references(file)) {
          const specifier = literal.text;
          const reason = file + ' references ' + specifier;
          if (specifier.startsWith('.')) {
            const target = resolve(dirname(file), specifier);
            assert.ok(
              target.startsWith(directory + sep) || (folder === 'tests' && target.startsWith(support)),
              reason,
            );
            continue;
          }
          if (!specifier.startsWith(prefix)) continue;
          const { owner, target } = workspaceTarget(specifier, file);
          assert.notEqual(owner, manifest.name, reason);
          if (folder === 'tests') continue;
          assert.ok(dependencies.has(owner), reason + ' without a declared dependency');
          actual.add(owner);
          assert.ok(
            client ||
              (!workspace.get(owner)!.directory.startsWith('packages/client/') &&
                !target.includes(sep + 'src' + sep + 'browser' + sep)),
            'Host depends on Client: ' + reason,
          );
          if (!typeOnly) {
            assert.ok(!pluginTargets.has(target), 'Static dependency on a plugin implementation: ' + reason);
            assert.ok(
              !target.includes(sep + 'src' + sep + 'server' + sep),
              'Cross-package server implementation import: ' + reason,
            );
          }
        }
      }
    }
    assert.deepEqual(actual, dependencies, manifest.name + ' has unused workspace dependencies');
  }
  checkCycles(graph);
  for (const folder of ['test', 'scripts', 'bin']) {
    for (const file of sources(join(root, folder))) {
      for (const { literal } of references(file)) {
        const specifier = literal.text;
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(file), specifier);
          assert.ok(
            !target.startsWith(packages + sep) && !target.startsWith(vendor),
            file + ' references ' + specifier,
          );
        } else if (specifier.startsWith(prefix)) workspaceTarget(specifier, file);
      }
    }
  }
  assert.ok(
    Object.keys(readManifest(join(root, 'package.json')).dependencies ?? {}).every(
      (name) => !name.startsWith(prefix),
    ),
  );
});

test('workspace entry points belong to their owning package', () => {
  for (const { name, directory, exports: entries = {} } of workspace.values()) {
    const entry = entries['.'];
    assert.equal(typeof entry === 'string' ? entry : entry?.default, './src/index.ts', name + ' root');
    for (const [key, target] of Object.entries(entries)) {
      const file = resolve(root, directory, typeof target === 'string' ? target : target.default);
      assert.ok(file.startsWith(resolve(root, directory) + sep) && existsSync(file), name + key);
    }
  }
  for (const { directory } of features) {
    const file = join(root, directory, 'src/index.ts');
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement))
        assert.ok(
          statement.exportClause && ts.isNamedExports(statement.exportClause),
          file + ' must explicitly name public exports',
        );
    }
  }
});

test('a Cordis capability contract has one owner', () => {
  const owners = new Map<string, string>();
  for (const { directory } of features) {
    for (const file of sources(join(root, directory, 'src'))) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      for (const statement of source.statements) {
        if (
          !ts.isModuleDeclaration(statement) ||
          !ts.isStringLiteral(statement.name) ||
          statement.name.text !== '@catyugu/mini-harness/cordis' ||
          !statement.body ||
          !ts.isModuleBlock(statement.body)
        )
          continue;
        for (const declaration of statement.body.statements) {
          if (!ts.isInterfaceDeclaration(declaration) || declaration.name.text !== 'Context') continue;
          for (const member of declaration.members) {
            if (!member.name || (!ts.isIdentifier(member.name) && !ts.isStringLiteral(member.name))) continue;
            const name = member.name.text;
            assert.ok(
              !owners.has(name) || owners.get(name) === file,
              name + ' is declared by ' + owners.get(name) + ' and ' + file,
            );
            owners.set(name, file);
          }
        }
      }
    }
  }
});
