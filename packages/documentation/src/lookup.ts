import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolResult } from '@mini-harness/tools';

interface Navigation {
  modules: Record<string, string[]>;
  activations: string[];
  pages: Record<string, string>;
  documents: Record<string, { hash: string; links: string[] }>;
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

export async function lookup(input: string, preference: unknown, signal: AbortSignal): Promise<ToolResult> {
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
    async function read(file: string) {
      if (posix.normalize(file) !== file || /[\\:]|^\//.test(file)) throw new Error('Invalid file');
      const absolute = resolve(root, file);
      if (!absolute.startsWith(root + sep) || (await realpath(absolute)) !== absolute)
        throw new Error('Untrusted package file');
      return readFile(absolute, { encoding: 'utf8', signal });
    }
    const manifest = JSON.parse(await read('package.json'));
    const index: Navigation = JSON.parse(await read('docs/reference/index.json'));
    const { modules, definitions, pages, spans, documents } = index;
    const names = [
      ...Object.keys(pages),
      ...Object.keys(modules).map((name) => 'modules/' + name),
      ...Object.keys(definitions),
    ];
    const children = new Set<string>();
    const prefix = path ? path + '/' : '';
    for (const key of names) {
      if (!key.startsWith(prefix)) continue;
      const part = key.slice(prefix.length).split('/')[0];
      if (part) children.add(path === 'events' ? key : prefix + part);
    }
    const version = manifest.name + '@' + manifest.version;
    if (!path && !match[1] && !match[3])
      return result(
        [
          version,
          'English: en  |  简体中文：zh',
          'en/cookbook/adding-a-tool  |  zh/cookbook/adding-a-tool',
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
      while (parent !== '.' && !names.some((key) => key === parent || key.startsWith(parent + '/')));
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
      if (order.includes('browser') && !order.includes('default') && !order.includes('node'))
        parts.push(zh ? '仅浏览器，不可在 Node 中运行时导入' : 'Browser only, not a Node runtime import');
      else if (order.includes('default') || order.includes('node'))
        parts.push(
          order.includes('browser')
            ? zh
              ? 'Host 和浏览器均可解析'
              : 'Resolves in Host and Browser'
            : zh
              ? 'Host 可解析'
              : 'Resolves in Host',
        );
      if (index.activations.includes(id)) parts.push(zh ? '插件激活入口' : 'Plugin activation entry');
      return parts.join(' · ');
    }
    if (conditions) {
      output.push(describe(module));
      // An augmentation-only entry can expose services or slots without
      // exporting a named symbol of its own.
      for (const [key, ids] of Object.entries(definitions)) {
        if (!key.startsWith('modules/') && ids.some((id) => spans[id]!.entry === './' + module))
          links.add(key);
      }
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
