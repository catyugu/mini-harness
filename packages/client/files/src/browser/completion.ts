import { fileEndpoints } from '@mini-harness/files/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { composerIdentity, type Suggestion } from '@mini-harness/client-conversation/browser/composer-api';
import { wait } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import { readDirectory } from './data.ts';

export function fileCompletion(ctx: Context) {
  const t = ctx.locale.bind('files');
  return ctx.miniComposer.completion('@', async ({ query, signal, show, replace, scope, workspaceId }) => {
    if (!workspaceId) return;
    const identity = composerIdentity(scope, workspaceId);
    const sessionId = scope.kind === 'session' ? scope.sessionId : undefined;
    const directory = { workspaceId, ...(sessionId === undefined ? {} : { sessionId }) };
    if (query.startsWith('"')) return;
    const reference = (path: string) => replace('@' + JSON.stringify(path));
    if (query) {
      await wait(120, signal);
      if (signal.aborted) return;
      const paths = await remoteCall(
        ctx,
        fileEndpoints.search,
        { id: workspaceId, ...(sessionId === undefined ? {} : { sessionId }), q: query },
        signal,
      );
      show(
        paths.map((path) => ({ label: path, file: { path }, run: () => reference(path) })),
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
          return [{ label: entry.name, file: { path: entry.path }, depth, run: () => reference(entry.path) }];
        const expanded = open.has(entry.path);
        const row: Suggestion = {
          label: entry.name,
          file: { path: entry.path, kind: expanded ? 'directory-open' : 'directory' },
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
                if (!signal.aborted) ctx.emit('conversation/feedback', error, identity);
              });
          },
        };
        return expanded
          ? [
              row,
              {
                label: t('reference', { name: entry.name }),
                file: { path: entry.path, kind: 'directory' },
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
        if (!listing.has(path)) listing.set(path, await readDirectory(ctx, directory, path, signal));
        open.add(path);
        draw();
      } finally {
        loading.delete(path);
      }
    };
    await expand('.');
  });
}
