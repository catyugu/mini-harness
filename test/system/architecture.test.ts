import assert from 'node:assert/strict';
import { existsSync, globSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { marked } from 'marked';
import {
  entryTarget,
  moduleReferences,
  readManifest,
  workspaceExport,
  workspacePackages,
} from '@mini-harness/package-assembly';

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

test('module bindings express an actual contract, including examples and code fences', () => {
  const check = (file: string, code: string) =>
    moduleReferences(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true));
  for (const form of ['import', 'export', 'import type', 'export type'])
    assert.throws(
      () => check('negative.ts', form + ' { /* comment */\n } from "plugin";'),
      /empty module binding/,
    );
  check(
    'valid.ts',
    'export {}; import "./style.css"; import Owner, {} from "plugin"; export type { Service } from "owner";',
  );
  for (const file of globSync(['examples/*/src/**/*.ts', 'examples/*/src/**/*.tsx'], { cwd: root }))
    references(join(root, file));
  for (const file of globSync('**/*.md', {
    cwd: root,
    exclude: [
      'vendor/**',
      '**/node_modules/**',
      '**/dist/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
    ],
  }))
    marked.walkTokens(marked.lexer(readFileSync(join(root, file), 'utf8')), (part) => {
      if (part.type === 'code' && /^(tsx?|jsx?|typescript|javascript)$/.test(part.lang ?? ''))
        check(file + (/x$/.test(part.lang!) ? '.tsx' : '.ts'), part.text);
    });
});

test('workspace packages use declared public dependencies without cycles', () => {
  const graph = new Map<string, Set<string>>();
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
        for (const literal of references(file)) {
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
          const { owner } = workspaceExport(workspace, specifier);
          assert.notEqual(owner, manifest.name, reason);
          if (folder === 'tests') continue;
          assert.ok(dependencies.has(owner), reason + ' without a declared dependency');
          actual.add(owner);
        }
      }
    }
    assert.deepEqual(actual, dependencies, manifest.name + ' has unused workspace dependencies');
  }
  checkCycles(graph);
  for (const folder of ['test', 'scripts', 'bin']) {
    for (const file of sources(join(root, folder))) {
      for (const literal of references(file)) {
        const specifier = literal.text;
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(file), specifier);
          assert.ok(
            !target.startsWith(packages + sep) && !target.startsWith(vendor),
            file + ' references ' + specifier,
          );
        } else if (specifier.startsWith(prefix)) workspaceExport(workspace, specifier);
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
  const code = new Map<string, RegExp>([
    ['.', /^\.\/src\/index\.ts$/],
    ['./shared', /^\.\/src\/shared\.ts$/],
    ['./client', /^\.\/src\/client\.ts$/],
    ['./frontend/browser', /^\.\/src\/browser\.tsx?$/],
  ]);
  for (const { directory, exports: entries = {} } of features) {
    for (const guide of ['README.md', 'README.zh.md', 'README.i18n.yaml'])
      assert.ok(existsSync(join(root, directory, guide)), directory + ': missing ' + guide);
    for (const [key, entry] of Object.entries(entries)) {
      const target = typeof entry === 'string' ? entry : Object.values(entry)[0]!;
      const reason = directory + ': ' + key;
      assert.ok(existsSync(join(root, directory, target)), reason);
      const rule = code.get(key);
      if (!rule) {
        assert.ok(key === './icon' || /^\.\/locale\/(en|zh)\.json$/.test(key), reason);
        assert.equal(entry, key === './icon' ? './icon.svg' : key, reason);
        continue;
      }
      assert.match(target, rule, reason);
      if (typeof entry !== 'string') {
        for (const [condition, path] of Object.entries(entry)) {
          assert.ok(['types', 'node', 'browser', 'default'].includes(condition), reason);
          assert.equal(path, target, reason);
        }
      }
      if (key === './frontend/browser')
        assert.ok(typeof entry !== 'string' && entry.browser && !entryTarget(entry, 'node'), reason);
      const file = join(root, directory, target);
      for (const statement of ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      ).statements)
        if (ts.isExportDeclaration(statement))
          assert.ok(statement.exportClause && ts.isNamedExports(statement.exportClause), reason);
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
          statement.name.text !== '@mini-harness/cordis' ||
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
