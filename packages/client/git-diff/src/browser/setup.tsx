import './style.css';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import { Button, DiffBlock, IconButton, type DiffPart } from '@mini-harness/ui-components';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResource } from '@mini-harness/ui-runtime/resource';
import { gitEndpoints } from '@mini-harness/git-diff/endpoints';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import type { ReactNode } from 'react';
import { en, zh } from './locale.ts';

function Inspection<T>({
  title,
  result,
  refresh,
  children,
  t,
  formatError,
}: {
  title: string;
  result: { data?: T; error?: unknown; pending: boolean };
  refresh(): void;
  children(data: T): ReactNode;
  t: TranslateNS<'git'>;
  formatError(error: unknown): string;
}) {
  let content: ReactNode = null;
  if (result.error !== undefined) content = formatError(result.error);
  else if (result.data !== undefined) content = children(result.data);
  return (
    <section>
      <header className="git-inspection-header">
        <strong>{title}</strong>
        <IconButton label={t('refreshTitle', { title })} name="refresh" onClick={refresh} />
      </header>
      <div aria-busy={result.pending || undefined}>{content}</div>
    </section>
  );
}

function GitDiff({ content, truncated, t }: { content: string; truncated?: boolean; t: TranslateNS<'git'> }) {
  const lines = content.trimEnd().split('\n');
  const rows = lines.slice(0, 5000).map((text): DiffPart => {
    if (/^(?:@@|diff |index |--- |\+\+\+ )/.test(text)) return { text, tone: 'muted' };
    if (text.startsWith('+')) return { text, tone: 'added' };
    if (text.startsWith('-')) return { text, tone: 'removed' };
    return { text };
  });
  if (truncated || lines.length > 5000) rows.push({ text: t('truncatedDiff'), tone: 'muted' });
  return <DiffBlock parts={rows} />;
}

function setup(ctx: Context) {
  ctx.locale.register('git', { en, zh });
  const { miniTabs: tabs, miniSlots: slots } = ctx;
  function resource<T>(
    fetch: (signal: AbortSignal) => Promise<T>,
    owner: { signal: AbortSignal; scope: string; active: boolean },
  ) {
    const model = createResource(fetch, owner.signal);
    const release = ctx.miniProjections.register('files', {
      sync(_revision, reconnect, id) {
        if (reconnect || !id || id === owner.scope) model.refresh();
      },
    });
    owner.signal.addEventListener('abort', release, { once: true });
    window.addEventListener('focus', model.refresh, { signal: owner.signal });
    model.setActive(owner.active);
    return model;
  }
  const readDiff = (owner: RightTabViewProps<string>) =>
    resource(
      (signal) => remoteCall(ctx, gitEndpoints.diff, { id: owner.scope, path: owner.data }, signal),
      owner,
    );
  const diffs = new WeakMap<AbortSignal, ReturnType<typeof readDiff>>();
  const diff = tabs.register<string>('git-diff.diff', {
    persistence: {
      save: (path) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? data : undefined),
    },
    title: (path) => ({
      en: 'Diff: ' + (path.split('/').at(-1) ?? path),
      zh: '差异：' + (path.split('/').at(-1) ?? path),
    }),
    View: slots.bind(
      (owner: RightTabViewProps<string>) => {
        let model = diffs.get(owner.signal);
        if (!model) {
          model = readDiff(owner);
          diffs.set(owner.signal, model);
        }
        model.setActive(owner.active);
        return { hooks: { result: model }, refresh: model.refresh };
      },
      function Diff({ data: path, useResult, refresh, t, formatError }) {
        return (
          <Inspection
            title={path}
            result={useResult((value) => value)}
            refresh={refresh}
            t={t}
            formatError={formatError}
          >
            {(data) => <GitDiff {...data} t={t} />}
          </Inspection>
        );
      },
      'git',
    ),
  });
  const readChanges = (owner: RightTabViewProps<null>) =>
    resource((signal) => remoteCall(ctx, gitEndpoints.changes, { id: owner.scope }, signal), owner);
  const changeSets = new WeakMap<AbortSignal, ReturnType<typeof readChanges>>();
  const changes = tabs.register<null>('git-diff.changes', {
    persistence: { save: () => null, restore: (data) => (data === null ? null : undefined) },
    title: () => ({ en: en.changes, zh: zh.changes }),
    View: slots.bind(
      (owner: RightTabViewProps<null>) => {
        let model = changeSets.get(owner.signal);
        if (!model) {
          model = readChanges(owner);
          changeSets.set(owner.signal, model);
        }
        model.setActive(owner.active);
        return {
          hooks: { result: model },
          refresh: model.refresh,
          open(path: string) {
            if (!owner.signal.aborted) diff.open({ owner: owner.scope, key: path, data: path });
          },
        };
      },
      function Changes({ useResult, refresh, open, t, formatError }) {
        return (
          <Inspection
            title={t('changes')}
            result={useResult((value) => value)}
            refresh={refresh}
            t={t}
            formatError={formatError}
          >
            {({ files, reason, truncated }) => (
              <>
                {files.map(({ path: sourcePath, status }) => {
                  const path = normalizeWorkspacePath(sourcePath);
                  const summary =
                    status === '??'
                      ? t('untracked')
                      : t('status', {
                          staged: status.charAt(0).trim() || '–',
                          working: status.charAt(1).trim() || '–',
                        });
                  return (
                    <Button
                      key={path}
                      variant="quiet"
                      className="git-change"
                      title={path}
                      onClick={() => open(path)}
                    >
                      {path}
                      <span title={summary}>{status}</span>
                    </Button>
                  );
                })}
                {!files.length && (reason ?? t('noChanges'))}
                {truncated && t('truncatedStatus')}
              </>
            )}
          </Inspection>
        );
      },
      'git',
    ),
  });
  tabs.contribute('changes', {
    title: { en: en.changes, zh: zh.changes },
    icon: 'list-checks',
    description: { en: en.inspect, zh: zh.inspect },
    order: 10,
    open: (workspaceId) => changes.open({ owner: workspaceId, key: 'changes', data: null }),
  });
}

export default { inject: ['miniTabs', 'miniSlots', 'miniProjections', 'locale'], apply: setup };
