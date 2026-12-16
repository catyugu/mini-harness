import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize, sep } from 'node:path';
import { marked } from 'marked';
import { parse } from 'yaml';

const [first, second, extra] = process.argv.slice(2);
const write = first === '--write';
const list = first === '--list';
const target = write ? second : list ? undefined : first;
if (extra || (second && !write) || (write && !target) || (target && !target.endsWith('.md')))
  throw new Error('Usage: doc-sync [--list | [--write] <file.md>]');

const canonical = (file: string) => normalize(file).split(sep).join('/');
const english = (file: string) => file.replace(/(?:\.zh)?\.md$|\.i18n\.yaml$/, '.md');
const chinese = (file: string) => file.replace(/\.md$/, '.zh.md');
const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
const files = globSync(['**/*.md', '**/*.i18n.yaml'], {
  exclude: [
    'vendor/**',
    '**/THIRD_PARTY_NOTICES.md',
    '**/node_modules/**',
    '**/dist/**',
    'coverage/**',
    'test-results/**',
    'playwright-report/**',
  ],
}).map(canonical);
const pairs = new Set(files.map(english));
if (new Set(files.map((file) => file.toLowerCase())).size !== files.length)
  throw new Error('Duplicate documentation paths (case-insensitive)');
const chosen = target ? english(canonical(target)) : undefined;
if (chosen && !pairs.has(chosen)) throw new Error('Unknown documentation pair: ' + chosen);

const anchors = new Map<string, Map<string, string>>();
function anchor(file: string, id: string) {
  let targets = anchors.get(file);
  if (!targets) {
    targets = new Map();
    let position = 0;
    for (const token of marked.lexer(read(file))) {
      if (token.type === 'heading') {
        const slug = token.text
          .toLowerCase()
          .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
          .replaceAll(' ', '-');
        let key = slug;
        for (let i = 1; targets.has(key); i++) key = slug + '-' + i;
        targets.set(key, String(++position));
      }
      if (token.type === 'html' || token.type === 'paragraph') {
        for (const match of token.raw.matchAll(/<a (?:name|id)=["']([^"']+)["']/g))
          targets.set(match[1]!, match[1]!);
      }
    }
    anchors.set(file, targets);
  }
  const key = targets.get(id);
  if (!key) throw new Error('Missing anchor ' + file + '#' + id);
  return key;
}

function link(file: string, href: string) {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return href.replace(/\.zh\.md(?=#|$)/, '.md');
  const [path, id] = decodeURIComponent(href).split('#');
  let to = path ? canonical(join(dirname(file), path)) : file;
  if (path?.startsWith('/') || to.startsWith('../') || !existsSync(to))
    throw new Error('Missing target ' + to);
  if (statSync(to).isDirectory() && pairs.has(to + '/README.md')) to += '/README.md';
  if (!pairs.has(english(to))) return to + (id ? '#' + id : '');
  if (to.endsWith('.zh.md') !== file.endsWith('.zh.md')) throw new Error('Wrong language: ' + href);
  return english(to) + (id ? '#' + anchor(to, id) : '');
}

interface Section {
  depth: number;
  title: string;
  blocks: string[];
  shape: string[];
  literals: string[];
}
function section(depth = 0, title = ''): Section {
  return { depth, title, blocks: [], shape: [], literals: [] };
}

function sections(file: string, switcher: string) {
  const tokens = marked.lexer(read(file)).filter((token) => token.type !== 'space');
  const first = tokens.findIndex(({ type }) => type === 'heading');
  const heading = tokens[first];
  if (heading?.type !== 'heading' || heading.depth !== 1 || tokens[first + 1]?.raw.trim() !== switcher)
    throw new Error(file + ': expected H1 followed by ' + switcher);
  tokens.splice(first + 1, 1);
  let current = section();
  const result = [current];
  let generated = '';
  for (const token of tokens) {
    if (token.type === 'html') {
      const marker = /^<!-- (BEGIN|END) GENERATED (\S+)(?: [^>]*)? -->$/.exec(token.raw.trim());
      if (!marker && /^<!-- (?:BEGIN|END) GENERATED\b/.test(token.raw))
        throw new Error(file + ': malformed generated block');
      if (marker) {
        if (marker[1] === 'BEGIN' ? !!generated : generated !== marker[2])
          throw new Error(file + ': invalid generated block ' + marker[2]);
        generated = marker[1] === 'BEGIN' ? marker[2]! : '';
        current.shape.push(token.raw.trimEnd());
        continue;
      }
    }
    if (generated) {
      current.shape.push(token.raw.trimEnd());
      continue;
    }
    if (token.type === 'heading') {
      if (token.depth === 1 && result.length > 1) throw new Error(file + ': duplicate H1');
      current = section(token.depth, token.text);
      result.push(current);
    }
    if (token.type !== 'code') current.blocks.push(token.raw.trimEnd());
    marked.walkTokens([token], (part) => {
      switch (part.type) {
        case 'list':
          current.shape.push('list:' + part.start + ':' + part.items.length);
          break;
        case 'table':
          current.shape.push('table:' + part.header.length + ':' + part.rows.length);
          break;
        case 'code':
          current.shape.push(part.raw.trimEnd());
          break;
        case 'codespan':
          current.literals.push('code:' + part.text);
          break;
        case 'link':
        case 'image':
          current.literals.push(part.type + ':' + link(file, part.href));
      }
    });
  }
  if (generated) throw new Error(file + ': unclosed generated block ' + generated);
  return result;
}

const hash = (part: Section) =>
  createHash('sha256').update(part.blocks.join('\n')).digest('hex').slice(0, 16);
function record(file: string) {
  const zh = chinese(file);
  const left = sections(file, 'English | [中文](' + basename(zh) + ')');
  const right = sections(zh, '[English](' + basename(file) + ') | 中文');
  if (left.length !== right.length) throw new Error('Heading count differs');
  const entries = new Map<string, { en: string; zh: string }>();
  const stack: { depth: number; slug: string }[] = [];
  for (const [i, a] of left.entries()) {
    const b = right[i]!;
    if (a.depth) {
      while (stack.length && stack.at(-1)!.depth >= a.depth) stack.pop();
      const slug =
        a.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'section';
      stack.push({ depth: a.depth, slug });
    }
    const path = '/' + stack.map(({ slug }) => slug).join('/');
    let key = path;
    for (let n = 2; entries.has(key); n++) key = path + '~' + n;
    if (a.depth !== b.depth || JSON.stringify(a.shape) !== JSON.stringify(b.shape))
      throw new Error(key + ': headings, lists, tables, code or generated blocks differ');
    if (JSON.stringify(a.literals.sort()) !== JSON.stringify(b.literals.sort()))
      throw new Error(key + ': inline code or links differ');
    if (a.blocks.length || b.blocks.length) entries.set(key, { en: hash(a), zh: hash(b) });
  }
  return entries;
}

function check(file: string) {
  const sidecar = file.replace(/\.md$/, '.i18n.yaml');
  for (const path of [file, chinese(file)]) if (!existsSync(path)) throw new Error('Missing ' + path);
  const entries = record(file);
  if (write) {
    const lines = [...entries].flatMap(([path, { en, zh }]) => [path + ':', '  en: ' + en, '  zh: ' + zh]);
    writeFileSync(sidecar, lines.join('\n') + '\n');
    return;
  }
  if (!existsSync(sidecar)) throw new Error('Missing ' + sidecar);
  const saved: Record<string, { en: string; zh: string }> = parse(read(sidecar), { schema: 'failsafe' });
  for (const path of new Set([...entries.keys(), ...Object.keys(saved)])) {
    const expected = entries.get(path);
    const value = saved[path];
    if (
      !expected ||
      !value ||
      Object.keys(value).length !== 2 ||
      expected.en !== value.en ||
      expected.zh !== value.zh
    )
      throw new Error(path + ': review both texts, then use --write ' + file);
  }
}

for (const file of chosen ? [chosen] : [...pairs].sort()) {
  try {
    check(file);
    if (list || chosen) console.log(file + ': ' + (write ? 'recorded' : 'ok'));
  } catch (error) {
    console.error(file + ': ' + (error instanceof Error ? error.message : String(error)));
    if (!list) process.exitCode = 1;
  }
}
