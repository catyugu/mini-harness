import { fileRoute } from '@mini-harness/workspaces/browser/file-views';
import type { Suggestion } from '@mini-harness/conversation/browser/composer-api';
import { browserRequest, wait } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import { readDirectory } from './tree.tsx';

export function fileCompletion(ctx: Context) {
  const selection = ctx.miniSelection;
  return ctx.miniComposer.completion('@', async ({ query, signal, show, replace }) => {
    const scope = selection.scope();
    if (!scope) return;
    if (query.startsWith('"')) return;
    const reference = (path: string) => replace('@' + JSON.stringify(path));
    if (query) {
      await wait(120, signal);
      if (signal.aborted) return;
      const paths = await browserRequest<string[]>(ctx, fileRoute(scope, '/files/search', { q: query }), {
        signal,
      });
      show(
        paths.map((path) => ({ id: path, label: path, kind: 'file', depth: 0, run: () => reference(path) })),
        'No matching files.',
      );
      return;
    }
    const listing = new Map<string, Awaited<ReturnType<typeof readDirectory>>>();
    const open = new Set<string>();
    const loading = new Set<string>();
    const options = (path: string, depth = 0): Suggestion[] =>
      (listing.get(path) ?? []).flatMap<Suggestion>((entry) => {
        if (!entry.directory)
          return [
            { id: entry.path, label: entry.name, kind: 'file', depth, run: () => reference(entry.path) },
          ];
        const expanded = open.has(entry.path);
        const row: Suggestion = {
          id: entry.path,
          label: entry.name,
          kind: 'folder',
          expanded,
          depth,
          run: (action) => {
            if (action === 'complete') {
              reference(entry.path + '/');
              return;
            }
            if (loading.has(entry.path)) return;
            if (expanded) {
              open.delete(entry.path);
              draw();
            } else
              void expand(entry.path).catch((error) => {
                if (!signal.aborted) ctx.emit('conversation/feedback', error);
              });
          },
        };
        return expanded
          ? [
              row,
              {
                id: entry.path + '/',
                label: 'Reference ' + entry.name + '/',
                kind: 'directory-reference',
                depth: depth + 1,
                run: () => reference(entry.path + '/'),
              },
              ...options(entry.path, depth + 1),
            ]
          : [row];
      });
    const draw = () => show(options('.'), 'This directory is empty.');
    const expand = async (path: string) => {
      loading.add(path);
      try {
        if (!listing.has(path)) listing.set(path, await readDirectory(ctx, scope, path, signal));
        open.add(path);
        draw();
      } finally {
        loading.delete(path);
      }
    };
    await expand('.');
  });
}
