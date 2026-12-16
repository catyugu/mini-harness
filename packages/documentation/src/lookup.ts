import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolResult } from '@mini-harness/tools';

interface Navigation {
  modules: Record<string, string[]>;
  pages: Record<string, string>;
  definitions: Record<string, number[]>;
  spans: { entry: string; file: string; start: number; end: number; hash: string }[];
}

function result(text: string, state: 'finished' | 'error' = 'finished'): ToolResult {
  return { state, content: [{ type: 'text', text }] };
}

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
      const absolute = resolve(root, file);
      if (!absolute.startsWith(root + sep) || (await realpath(absolute)) !== absolute)
        throw new Error('Untrusted package file');
      return readFile(absolute, { encoding: 'utf8', signal });
    }
    const manifest = JSON.parse(await read('package.json'));
    const index: Navigation = JSON.parse(await read('docs/reference/index.json'));
    const { modules, definitions, pages, spans } = index;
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
      if (part) children.add(prefix + part);
    }
    const version = manifest.name + '@' + manifest.version;
    if (!path && !match[1])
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
      if (id.endsWith('/host') || id.includes('/frontend/browser'))
        parts.push(zh ? '插件激活入口' : 'Plugin activation entry');
      return parts.join(' · ');
    }
    if (conditions) output.push(describe(module));
    if (file) {
      const source = zh ? file.replace(/\.md$/, '.zh.md') : file;
      if (
        !/^(?:README|SECURITY)(?:\.zh)?\.md$|^docs\/.+\.md$|^examples\/.+\.(?:md|tsx?|json|css|mjs)$/.test(
          source,
        )
      )
        throw new Error('Not a document');
      const body = await read(source);
      output.push(source, body);
      if (file.endsWith('.md')) {
        for (const link of body.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
          const to = posix.join(posix.dirname(file), link[1]!).replace(/\.zh\.md$/, '.md');
          const target = Object.keys(pages).find((key) => pages[key] === to);
          if (target) links.add(target);
        }
        for (const key of body.matchAll(/[\x60]((?:modules|services|events|slots)\/[^\x60]+)[\x60]/g))
          if (names.includes(key[1]!)) links.add(key[1]!);
      }
    }
    for (const id of ids ?? []) {
      const span = spans[id]!;
      const target = manifest.exports[span.entry].types;
      const source = posix.join(posix.dirname(target), span.file);
      if (!source.endsWith('.d.ts')) throw new Error('Not a declaration');
      const content = await read(source);
      const declaration = content.slice(span.start, span.end);
      if (
        span.start < 0 ||
        span.end > content.length ||
        !declaration ||
        createHash('sha256').update(declaration).digest('hex').slice(0, 16) !== span.hash
      )
        throw new Error('Stale declaration');
      const entry = span.entry.slice(2);
      const owner = module ? module.slice(0, module.lastIndexOf('/')) : entry;
      output.push(
        describe(owner),
        span.file + ':' + content.slice(0, span.start).split('\n').length,
        declaration,
      );
      links.add('modules/' + owner);
      for (const token of declaration.match(/\b[A-Z]\w*/g) ?? []) {
        const key = 'modules/' + owner + '/' + token;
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
