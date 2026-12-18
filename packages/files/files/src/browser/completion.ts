import type { SelectionPort } from '@mini-harness/session-selection/client';
import { wait } from '@mini-harness/transport/client';
import type { Suggestion } from '@mini-harness/conversation-composer/client';
import type { Context } from '@mini-harness/cordis';
import { readDirectory } from './data.ts';

export function fileCompletion(
  ctx: Pick<Context, 'emit' | 'locale' | 'remote.files' | 'miniComposer'> & {
    miniSelection: Pick<SelectionPort, 'scope'>;
  },
) {
  const files = ctx['remote.files'];
  const selection = ctx.miniSelection;
  const t = ctx.locale.bind('files');
  return ctx.miniComposer.completion('@', async ({ query, signal, show, replace }) => {
    const scope = selection.scope();
    if (!scope || query.startsWith('"')) return;
    const { workspaceId, sessionId } = scope;
    const reference = (path: string) => replace('@' + JSON.stringify(path));
    if (query) {
      await wait(120, signal);
      if (signal.aborted) return;
      const paths = await files.search(
        { id: workspaceId, ...(sessionId === undefined ? {} : { sessionId }), q: query },
        signal,
      );
      show(
        paths.map((path) => ({ label: path, icon: 'file', run: () => reference(path) })),
        t('noMatching'),
      );
      return;
    }
    const listing = new Map<string, Awaited<ReturnType<typeof readDirectory>>>();
    const open = new Set<string>();
    const loading = new Set<string>();
    const options = (path: string, depth = 0): Suggestion[] =>
      (listing.get(path) ?? []).flatMap<Suggestion>((entry) => {
        if (!entry.directory)
          return [{ label: entry.name, icon: 'file', depth, run: () => reference(entry.path) }];
        const expanded = open.has(entry.path);
        const row: Suggestion = {
          label: entry.name,
          icon: expanded ? 'folder-open' : 'folder',
          expanded,
          depth,
          run: (complete) => {
            if (complete) {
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
                label: t('reference', { name: entry.name }),
                icon: 'folder',
                depth: depth + 1,
                run: () => reference(entry.path + '/'),
              },
              ...options(entry.path, depth + 1),
            ]
          : [row];
      });
    const draw = () => show(options('.'), t('emptyCompletion'));
    const expand = async (path: string) => {
      loading.add(path);
      try {
        if (!listing.has(path)) listing.set(path, await readDirectory(files, { ...scope, path }, signal));
        open.add(path);
        draw();
      } finally {
        loading.delete(path);
      }
    };
    await expand('.');
  });
}
