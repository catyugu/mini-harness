import './style.css';
import { useCallback } from 'react';
import { fileRoute } from '@mini-harness/ui-workspaces/browser/route';
import { useFileRead } from '@mini-harness/ui-workspaces/browser/file-views';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import { Button, DiffBlock, IconButton, type DiffPart } from '@mini-harness/ui-components';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { BrowserProjectionPort } from '@mini-harness/ui-runtime/projection-api';
import type { Context } from 'mini-harness/cordis';
import type { ReactNode } from 'react';

interface GitChange {
  path: string;
  status: string;
}
interface Changes {
  available: boolean;
  files: GitChange[];
  truncated?: boolean;
  reason?: string;
}
interface Diff {
  content: string;
  truncated?: boolean;
}

function Inspection<T>({
  projections,
  workspace,
  signal,
  active,
  title,
  fetch,
  children,
}: {
  projections: BrowserProjectionPort;
  workspace: string;
  signal: AbortSignal;
  active: boolean;
  title: string;
  fetch(signal: AbortSignal): Promise<T>;
  children(data: T): ReactNode;
}) {
  const result = useFileRead(projections, signal, active, fetch, workspace);
  return (
    <section>
      <header className="git-inspection-header">
        <strong>{title}</strong>
        <IconButton label={'Refresh ' + title} name="refresh" onClick={result.refresh} />
      </header>
      <div aria-busy={result.pending || undefined}>
        {result.error ?? (result.data === undefined ? null : children(result.data))}
      </div>
    </section>
  );
}

function GitDiff({ content, truncated }: Diff) {
  const lines = content.trimEnd().split('\n');
  const rows = lines.slice(0, 5000).map((text): DiffPart => {
    if (/^(?:@@|diff |index |--- |\+\+\+ )/.test(text)) return { text, tone: 'muted' };
    if (text.startsWith('+')) return { text, tone: 'added' };
    if (text.startsWith('-')) return { text, tone: 'removed' };
    return { text };
  });
  if (truncated || lines.length > 5000) rows.push({ text: '… Diff is truncated.', tone: 'muted' });
  return <DiffBlock parts={rows} />;
}

function setup(ctx: Context) {
  const tabs = ctx.miniTabs;
  const projections = ctx.miniProjections;
  const diff = tabs.register<string>('git-diff.diff', {
    persistence: {
      save: (path) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? data : undefined),
    },
    title: (path) => 'Diff: ' + (path.split('/').at(-1) ?? path),
    View({ data: path, scope: workspaceId, signal, active }) {
      const fetch = useCallback(
        (signal: AbortSignal) =>
          browserRequest<Diff>(ctx, fileRoute({ workspaceId }, '/files/diff', { path }), { signal }),
        [workspaceId, path],
      );
      return (
        <Inspection
          projections={projections}
          workspace={workspaceId}
          signal={signal}
          active={active}
          title={path}
          fetch={fetch}
        >
          {(data) => <GitDiff {...data} />}
        </Inspection>
      );
    },
  });
  const changes = tabs.register<null>('git-diff.changes', {
    persistence: {
      save: () => null,
      restore: (data) => (data === null ? null : undefined),
    },
    title: () => 'Git changes',
    View({ scope: workspaceId, signal, active }) {
      const fetch = useCallback(
        (signal: AbortSignal) =>
          browserRequest<Changes>(ctx, fileRoute({ workspaceId }, '/files/changes'), { signal }),
        [workspaceId],
      );
      return (
        <Inspection
          projections={projections}
          workspace={workspaceId}
          signal={signal}
          active={active}
          title="Git changes"
          fetch={fetch}
        >
          {({ files, reason, truncated }) => (
            <>
              {files.map(({ path: sourcePath, status }) => {
                const path = normalizeWorkspacePath(sourcePath);
                const summary =
                  status === '??'
                    ? 'Untracked'
                    : `Staged: ${status.charAt(0).trim() || '–'}, working tree: ${status.charAt(1).trim() || '–'}`;
                return (
                  <Button
                    key={path}
                    variant="quiet"
                    className="git-change"
                    title={path}
                    onClick={() => {
                      if (!signal.aborted) diff.open({ owner: workspaceId, key: path, data: path });
                    }}
                  >
                    {path}
                    <span title={summary}>{status}</span>
                  </Button>
                );
              })}
              {!files.length && (reason ?? 'No Git changes.')}
              {truncated && 'Git status is truncated.'}
            </>
          )}
        </Inspection>
      );
    },
  });
  tabs.contribute('changes', {
    title: 'Git changes',
    icon: 'list-checks',
    description: 'Inspect changes in this repository.',
    order: 10,
    open: (workspaceId) => changes.open({ owner: workspaceId, key: 'changes', data: null }),
  });
}

export default { inject: ['miniTabs', 'miniProjections'], provide: [], apply: setup };
