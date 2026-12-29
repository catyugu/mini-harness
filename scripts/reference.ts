import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { marked } from 'marked';
import ts from 'typescript';

interface Span {
  entry: string;
  file: string;
  start: number;
  end: number;
  hash: string;
  links?: string[];
}

type Export = string | { types: string; browser?: string; default?: string; node?: string };
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const portable = (path: string) => path.split(sep).join('/');

/** The staged manifest, not workspace conventions, defines the available imports. */
export function writeReference(directory: string, packageRoots: ReadonlyMap<string, string>) {
  const root = resolve(directory);
  const { exports }: { exports: Record<string, Export> } = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  );
  const owners = new Map<string, string>();
  const modules: Record<string, string[]> = Object.create(null);
  const definitions: Record<string, number[]> = Object.create(null);
  const spans: Span[] = [];
  const activations: string[] = [];
  for (const [key, target] of Object.entries(exports)) {
    const id = key.slice(2);
    if (typeof target === 'string') {
      modules[id] = [key.includes('*') ? 'pattern' : 'resource'];
      continue;
    }
    if (!target.types) throw new Error(key + ': missing types condition');
    const file = resolve(root, target.types);
    if (!file.startsWith(root + sep) || !existsSync(file)) throw new Error(key + ': missing ' + target.types);
    modules[id] = Object.keys(target);
    if (!owners.has(file)) owners.set(file, key);
  }

  const program = ts.createProgram([...owners.keys()], {
    module: ts.ModuleKind.NodeNext,
    types: [],
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const inside = (source: ts.SourceFile) => resolve(source.fileName).startsWith(root + sep);
  const identities = new Map<ts.Node, number>();
  function index(node: ts.Node, entry: string) {
    if (ts.isVariableDeclaration(node)) node = node.parent.parent;
    const previous = identities.get(node);
    if (previous !== undefined) return previous;
    const source = node.getSourceFile();
    const start = node.getStart(source, true);
    const end = node.end;
    entry = owners.get(resolve(source.fileName)) ?? entry;
    const target = exports[entry];
    if (
      !target ||
      typeof target === 'string' ||
      !inside(source) ||
      start < 0 ||
      start >= end ||
      end > source.text.length
    )
      throw new Error(entry + ': invalid declaration ' + source.fileName);
    const file = portable(relative(dirname(resolve(root, target.types)), source.fileName));
    const hash = digest(source.text.slice(start, end));
    const id = spans.length;
    spans.push({ entry, file, start, end, hash });
    identities.set(node, id);
    return id;
  }

  // Traverse only declaration edges reachable from public roots. A merged Context
  // contains both runtimes; the file declaring each member determines its source.
  for (const [file, entry] of owners) {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(entry + ': missing declaration source ' + file);
    for (const statement of source.statements) {
      if (
        (ts.isExportDeclaration(statement) || ts.isImportDeclaration(statement)) &&
        statement.moduleSpecifier
      ) {
        const linked = checker
          .getSymbolAtLocation(statement.moduleSpecifier)
          ?.declarations?.find(ts.isSourceFile);
        if (linked && inside(linked) && !owners.has(resolve(linked.fileName)))
          owners.set(resolve(linked.fileName), entry);
      }
    }
  }

  const seen = new Map<string, ts.Symbol>();
  function addMembers(type: ts.InterfaceDeclaration, group: string, entry: string) {
    for (const member of type.members) {
      const key = member.name;
      if (!key || (!ts.isIdentifier(key) && !ts.isStringLiteral(key))) continue;
      const path = group + '/' + key.text;
      const symbol = checker.getSymbolAtLocation(key);
      if (!symbol || (seen.has(path) && (seen.get(path) !== symbol || !ts.isMethodSignature(member))))
        throw new Error(entry + ': ambiguous member ' + path);
      seen.set(path, symbol);
      (definitions[path] ??= []).push(index(member, entry));
    }
  }

  const registries = new Map([
    ['./cordis/Context', 'services'],
    ['./cordis/Events', 'events'],
    ['./ui-slots/SlotMap', 'slots'],
    ['./ui-slots/SlotFactoryMap', 'factories'],
  ]);
  const canonical = new Map<ts.Symbol, string>();
  const original = (symbol: ts.Symbol) =>
    checker.getMergedSymbol(symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const directories = new Set(packageRoots.values());
  function declaringPackage(file: string) {
    for (let dir = dirname(resolve(file)); dir.startsWith(root + sep); dir = dirname(dir))
      if (directories.has(dir)) return dir;
  }
  // Inspect the original TS symbol: an aliased value or type still belongs to its defining package.
  for (const [entry, target] of Object.entries(exports)) {
    if (typeof target === 'string') continue;
    const source = program.getSourceFile(resolve(root, target.types));
    const module = source && checker.getSymbolAtLocation(source);
    if (!module) throw new Error(entry + ': missing declaration module');
    const items = checker.getExportsOfModule(module);
    // Match the loader's callable or { apply } contract, not a path suffix
    // or an arbitrary default export. Do not evaluate the module.
    const plugin =
      items.find((item) => item.name === 'default') ?? items.find((item) => item.name === 'apply');
    if (plugin) {
      const type = checker.getTypeOfSymbolAtLocation(plugin, source);
      const apply = plugin.name === 'default' && type.getProperty('apply');
      if (
        type.getCallSignatures().length ||
        type.getConstructSignatures().length ||
        (apply && checker.getTypeOfSymbolAtLocation(apply, source).getCallSignatures().length)
      )
        activations.push(entry.slice(2));
    }
    for (const item of items) {
      const symbol = original(item);
      if (!symbol.declarations?.length) throw new Error(entry + ': unresolved ' + item.name);
      const local = symbol.declarations.filter((node) => inside(node.getSourceFile()));
      const owner = packageRoots.get(entry);
      const address = 'modules/' + entry.slice(2) + '/' + item.name;
      const previous = canonical.get(symbol);
      if (owner) {
        if (!local.some((node) => declaringPackage(node.getSourceFile().fileName) === owner))
          throw new Error(entry + ': forwards ' + item.name + ' from another package');
        if (previous && previous !== address) throw new Error(address + ': already published at ' + previous);
      }
      if (!previous) canonical.set(symbol, address);
      // A declaration merge can span packages. Index the original registry symbol,
      // not an interface that happens to have the same spelling in a source file.
      const group = registries.get(entry + '/' + item.name);
      if (group)
        for (const node of local) {
          if (!ts.isInterfaceDeclaration(node)) continue;
          const owner = owners.get(resolve(node.getSourceFile().fileName));
          // Core Cordis infrastructure is not a Harness capability contribution.
          if (owner && (group === 'slots' || group === 'factories' || owner !== './cordis'))
            addMembers(node, group, owner);
        }
      const declarations = local.length ? local : (item.declarations ?? []);
      if (!declarations.length || definitions[address] || Object.hasOwn(modules, address.slice(8)))
        throw new Error(entry + ': missing or ambiguous export ' + item.name);
      definitions[address] = [...new Set(declarations.map((node) => index(node, entry)))];
    }
  }

  for (const [node, id] of identities) {
    const links = new Set<string>();
    function visit(child: ts.Node) {
      if (ts.isIdentifier(child)) {
        const symbol = checker.getSymbolAtLocation(child);
        const path = symbol && canonical.get(original(symbol));
        if (path && !definitions[path]?.includes(id)) links.add(path);
      }
      ts.forEachChild(child, visit);
    }
    visit(node);
    if (links.size) spans[id]!.links = [...links];
  }
  const pages: Record<string, string> = Object.create(null);
  const files = globSync(['README.md', 'SECURITY.md', 'docs/**/*.md', 'examples/**/*'], {
    cwd: root,
    exclude: ['**/node_modules/**', '**/dist/**'],
  })
    .map(portable)
    .sort();
  for (const file of files) {
    if (file.endsWith('.zh.md')) continue;
    if (!/\.(?:md|tsx?|json|mjs|css|ya?ml)$/.test(file)) continue;
    if (file.endsWith('.md') && !existsSync(join(root, file.replace(/\.md$/, '.zh.md'))))
      throw new Error('Missing translation: ' + file);
    const path =
      file === 'docs/README.md'
        ? 'guides'
        : file
            .replace(/^docs\//, '')
            .replace(/\/README\.md$/, '')
            .replace(/\.md$/, '');
    if (pages[path] || definitions[path]) throw new Error('Duplicate documentation address: ' + path);
    pages[path] = file;
  }

  // Resolve guide links once while the Markdown parser is available. The
  // installed tool only follows these logical addresses, never arbitrary links.
  const addresses = new Map<string, string>();
  for (const [key, file] of Object.entries(pages)) {
    addresses.set(file, key);
    if (file.endsWith('.md')) addresses.set(file.replace(/\.md$/, '.zh.md'), key);
  }
  const symbols = new Map<string, string>();
  for (const key of Object.keys(definitions)) {
    const name = key.slice(key.lastIndexOf('/') + 1);
    symbols.set(name, symbols.has(name) ? '' : key);
  }
  const documents: Record<string, { hash: string; links: string[]; title?: string }> = Object.create(null);
  for (const [file, key] of addresses) {
    const body = readFileSync(join(root, file), 'utf8');
    const links = new Set<string>();
    let title: string | undefined;
    if (file.endsWith('.md')) {
      marked.walkTokens(marked.lexer(body), (token) => {
        if (key.startsWith('cookbook/') && token.type === 'heading' && token.depth === 1) title = token.text;
        if (token.type === 'codespan') {
          const address = token.text.replace(/^(?:en|zh)\//, '');
          if (definitions[address] || (address.startsWith('modules/') && modules[address.slice(8)]))
            links.add(address);
          else {
            const symbol = symbols.get(address);
            if (symbol) links.add(symbol);
          }
        }
        if (token.type !== 'link' && token.type !== 'image') return;
        const [path] = token.href.split('#');
        if (!path || /^(?:\w+:|\/\/)/.test(path)) return;
        const target = addresses.get(posix.join(posix.dirname(file), path));
        if (!target) throw new Error(file + ': unpublished link ' + path);
        if (target !== key) links.add(target);
      });
    }
    documents[file] = { hash: digest(body), links: [...links], ...(title ? { title } : {}) };
  }
  // Materialize directory listings and augmentation links once for this release.
  const children: Record<string, string[]> = Object.create(null);
  const links: Record<string, string[]> = Object.create(null);
  const names = [
    ...Object.keys(pages),
    ...Object.keys(modules).map((id) => 'modules/' + id),
    ...Object.keys(definitions),
  ];
  for (const key of names) {
    let parent = '';
    for (const part of key.split('/')) {
      const child = parent ? parent + '/' + part : part;
      (children[parent] ??= []).push(parent === 'events' ? key : child);
      parent = child;
    }
    children[key] ??= [];
  }
  for (const key of Object.keys(children)) children[key] = [...new Set(children[key])].sort();
  for (const [key, ids] of Object.entries(definitions)) {
    if (key.startsWith('modules/')) continue;
    for (const entry of new Set(ids.map((id) => spans[id]!.entry.slice(2)))) (links[entry] ??= []).push(key);
  }
  const output = join(root, 'docs/reference');
  mkdirSync(output, { recursive: true });
  writeFileSync(
    join(output, 'index.json'),
    JSON.stringify({ modules, activations, definitions, spans, pages, documents, children, links }) + '\n',
  );
}
