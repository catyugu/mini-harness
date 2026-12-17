import { createHash } from 'node:crypto';
import { open, readFile, realpath } from 'node:fs/promises';
import { dirname, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolResult } from '@mini-harness/tools';

interface Navigation {
  modules: Record<string, string[]>;
  activations: string[];
  pages: Record<string, string>;
  documents: Record<string, { hash: string; links: string[]; title?: string }>;
  definitions: Record<string, number[]>;
  spans: { entry: string; file: string; start: number; end: number; hash: string }[];
}

function result(text: string, state: 'finished' | 'error' = 'finished'): ToolResult {
  return { state, content: [{ type: 'text', text }] };
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const own = <T>(map: Record<string, T>, key: string) => (Object.hasOwn(map, key) ? map[key] : undefined);

function page(text: string, number: number, address: string, zh: boolean) {
  const limit = 6000;
  for (let current = 1; text; current++) {
    let end = text.length;
    if (end > limit) {
      end = text.lastIndexOf('\n##', limit);
      if (end < 1) end = text.lastIndexOf('\n', limit);
      if (end < 1) end = limit;
    }
    if (number === current) {
      const next =
        end < text.length ? '\n\n' + (zh ? '续读：' : 'Next: ') + address + '#' + (current + 1) : '';
      return result(text.slice(0, end) + next);
    }
    text = text.slice(end);
  }
  return result((zh ? '无此段落：' : 'Unknown page: ') + address, 'error');
}

function navigation(text: string) {
  const index: Navigation = JSON.parse(text);
  const children = new Map<string, Set<string>>();
  for (const key of [
    ...Object.keys(index.pages),
    ...Object.keys(index.modules).map((id) => 'modules/' + id),
    ...Object.keys(index.definitions),
  ]) {
    let parent = '';
    for (const part of key.split('/')) {
      const child = parent ? parent + '/' + part : part;
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(parent === 'events' ? key : child);
      parent = child;
    }
    if (!children.has(key)) children.set(key, new Set());
  }
  const links = new Map<string, Set<string>>();
  for (const [key, ids] of Object.entries(index.definitions)) {
    if (key.startsWith('modules/')) continue;
    for (const id of ids) {
      const entry = index.spans[id]!.entry.slice(2);
      if (!links.has(entry)) links.set(entry, new Set());
      links.get(entry)!.add(key);
    }
  }
  return { ...index, children, links };
}

// Recheck the installed file on each call. Never retain a failed read or the caller's signal.
function installed<T>(parse: (text: string) => T) {
  let cached: { revision: string; value: T } | undefined;
  return async (path: string, signal: AbortSignal) => {
    await using file = await open(path);
    const { dev, ino, size, mtimeNs, ctimeNs } = await file.stat({ bigint: true });
    signal.throwIfAborted();
    const revision = [dev, ino, size, mtimeNs, ctimeNs].join('/');
    if (cached?.revision !== revision)
      cached = { revision, value: parse(await file.readFile({ encoding: 'utf8', signal })) };
    return cached.value;
  };
}

const readIndex = installed(navigation);
const readManifest = installed(JSON.parse);

export async function lookup(
  input: string,
  preference: 'en' | 'zh' | undefined,
  signal: AbortSignal,
): Promise<ToolResult> {
  signal.throwIfAborted();
  const match = /^(?:(zh|en)(?:\/|$))?([^#]*)(?:#([1-9]\d*))?$/.exec(input);
  const language = match?.[1] ?? preference;
  const zh = language === 'zh';
  const path = match?.[2] ?? '';
  const address = (key: string) => (zh ? 'zh/' : 'en/') + key;
  if (!match || (path && path.split('/').some((part) => !/^[\w$*-][\w$*.-]*$/.test(part))))
    return result(zh ? '仅限文档目录中的逻辑地址。' : 'Use a logical documentation address only.', 'error');

  try {
    const root = dirname(fileURLToPath(import.meta.resolve('@catyugu/mini-harness/package.json')));
    async function trusted(file: string) {
      if (posix.normalize(file) !== file || /[\\:]|^\//.test(file)) throw new Error('Invalid file');
      const absolute = resolve(root, file);
      if (!absolute.startsWith(root + sep) || (await realpath(absolute)) !== absolute)
        throw new Error('Untrusted package file');
      return absolute;
    }
    async function read(file: string) {
      return readFile(await trusted(file), { encoding: 'utf8', signal });
    }
    const manifest = await readManifest(await trusted('package.json'), signal);
    const index = await readIndex(await trusted('docs/reference/index.json'), signal);
    signal.throwIfAborted();
    const { modules, definitions, pages, spans, documents } = index;
    const children = index.children.get(path) ?? new Set<string>();
    const version = manifest.name + '@' + manifest.version;
    if (!path && !match[1] && !match[3])
      return result(
        [
          version,
          'English: en  |  简体中文：zh',
          ...Object.entries(pages).flatMap(([key, file]) => {
            const title = documents[file]?.title;
            const chinese = documents[file.replace(/\.md$/, '.zh.md')]?.title;
            return title && chinese ? [title + ': en/' + key + '  |  ' + chinese + '：zh/' + key] : [];
          }),
          [...children].sort().join(' · '),
        ].join('\n'),
      );

    const module = path.startsWith('modules/') ? path.slice(8) : '';
    const conditions = own(modules, module);
    const file = own(pages, path);
    const ids = own(definitions, path);
    if (!conditions && !file && !ids && !children.size) {
      let parent = path;
      do parent = posix.dirname(parent);
      while (parent !== '.' && !index.children.has(parent));
      return result(
        (zh ? '未知条目。请查看：' : 'Unknown entry. Open: ') + address(parent === '.' ? '' : parent),
        'error',
      );
    }
    if (language !== 'en' && language !== 'zh')
      return result('English: en/' + path + '\n简体中文：zh/' + path);

    const output = [version + ' · ' + address(path)];
    const links = new Set<string>();
    function describe(id: string) {
      const order = own(modules, id);
      if (!order) throw new Error('Missing module');
      const parts = [manifest.name + '/' + id, order.join(' → ')];
      if (index.activations.includes(id)) parts.push(zh ? '插件激活入口' : 'Plugin activation entry');
      return parts.join(' · ');
    }
    if (conditions) {
      output.push(describe(module));
      for (const key of index.links.get(module) ?? []) links.add(key);
      if (conditions.includes('types') && !children.size && !links.size)
        output.push(zh ? '无具名导出。' : 'No named exports.');
    }
    if (path.startsWith('slots/') && ids) output.push(zh ? '浏览器插槽' : 'Browser slot');
    if (file) {
      const source = zh ? file.replace(/\.md$/, '.zh.md') : file;
      if (
        !/^(?:README|SECURITY)(?:\.zh)?\.md$|^docs\/.+\.md$|^examples\/.+\.(?:md|tsx?|json|css|mjs)$/.test(
          source,
        )
      )
        throw new Error('Not a document');
      const document = own(documents, source);
      if (!document) throw new Error('Missing document');
      const body = await read(source);
      if (digest(body) !== document.hash) throw new Error('Stale document');
      output.push(source, body);
      for (const link of document.links) links.add(link);
    }
    for (const id of ids ?? []) {
      const span = spans[id]!;
      const target = manifest.exports[span.entry].types;
      const source = posix.join(posix.dirname(target), span.file);
      if (!target.startsWith('./') || !target.endsWith('.d.ts') || !source.endsWith('.d.ts'))
        throw new Error('Not a declaration');
      const content = await read(source);
      const declaration = content.slice(span.start, span.end);
      if (span.start < 0 || span.end > content.length || !declaration || digest(declaration) !== span.hash)
        throw new Error('Stale declaration');
      const entry = span.entry.slice(2);
      const owner = module ? module.slice(0, module.lastIndexOf('/')) : entry;
      output.push(describe(owner));
      if (entry !== owner) output.push((zh ? '声明来源：' : 'Declared by: ') + describe(entry));
      output.push(span.file + ':' + content.slice(0, span.start).split('\n').length, declaration);
      links.add('modules/' + owner);
      links.add('modules/' + entry);
      for (const token of declaration.match(/\b[A-Z]\w*/g) ?? []) {
        const key = 'modules/' + entry + '/' + token;
        if (key !== path && own(definitions, key)) links.add(key);
      }
    }
    for (const child of [...children].sort()) links.add(child);
    if (links.size) output.push([...links].map(address).join('\n'));
    return page(output.join('\n\n'), Number(match[3] ?? 1), address(path), zh);
  } catch {
    signal.throwIfAborted();
    return result(
      (zh ? '文档缺失、失效或超出安装范围：' : 'Missing, invalid or unsafe installed reference: ') +
        address(path),
      'error',
    );
  }
}
