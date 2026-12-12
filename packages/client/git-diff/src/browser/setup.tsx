import css from './style.module.css';
import type {} from '@mini-harness/ui-layout/browser/api';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import { Button, DiffBlock, FileTypeIcon, PathLabel, type DiffPart } from '@mini-harness/ui-primitives';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { gitEndpoints } from '@mini-harness/git-diff/endpoints';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { Context } from '@catyugu/mini-harness/cordis';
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
      <header className={css['git-inspection-header']!}>
        <strong>{title}</strong>
        <Button label={t('refreshTitle', { title })} icon="refresh" onClick={refresh} />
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
  const { miniTabs: tabs } = ctx;
  function resource<D, T>(load: (owner: { scope: string; data: D }, signal: AbortSignal) => Promise<T>) {
    const provider = createResourceProvider(
      {
        key: (owner: { scope: string; data: D }) => JSON.stringify([owner.scope, owner.data]),
        load,
      },
      ctx.fiber,
      (error) => ctx.logger.error(error),
    );

    ctx.miniProjections.register('files', {
      sync(_revision, reconnect, id) {
        return provider.invalidate((owner) => reconnect || !id || id === owner.scope);
      },
    });
    window.addEventListener(
      'focus',
      () => {
        void provider.invalidate();
      },
      { signal: ctx.fiber.signal },
    );
    return provider;
  }
  const readDiff = resource((owner: { scope: string; data: string }, signal) =>
    remoteCall(ctx, gitEndpoints.diff, { id: owner.scope, path: owner.data }, signal),
  );
  const diff = tabs.register<string>('git-diff.diff', {
    persistence: {
      save: (path) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? data : undefined),
    },
    title: (path) => ({
      en: 'Diff: ' + (path.split('/').at(-1) ?? path),
      zh: '差异：' + (path.split('/').at(-1) ?? path),
    }),
  });
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      {
        name: 'panel.tab',
        key: 'git-diff.diff',
        inject: () => ({ keyedHooks: { result: readDiff.source }, refresh: readDiff.refresh }),
        locale: 'git',
      },
      function Diff({ data, scope, active, useResult, refresh, t, formatError }) {
        const path = data as string;
        const descriptor = { scope, data: path };
        return (
          <Inspection
            title={path}
            result={useResult(active ? descriptor : undefined, (value) => value)}
            refresh={() => refresh(descriptor)}
            t={t}
            formatError={formatError}
          >
            {(data) => <GitDiff {...data} t={t} />}
          </Inspection>
        );
      },
    ),
  );

  ctx.miniSlots.inject('panel.tab.title', () =>
    ctx.miniSlots.register(
      { name: 'panel.tab.title', key: 'git-diff.diff' },
      function Title({ data, title }) {
        const path = data as string;
        return (
          <>
            <FileTypeIcon path={path} />
            {title}
          </>
        );
      },
    ),
  );

  const readChanges = resource((owner: { scope: string; data: null }, signal) =>
    remoteCall(ctx, gitEndpoints.changes, { id: owner.scope }, signal),
  );
  const changes = tabs.register<null>('git-diff.changes', {
    persistence: { save: () => null, restore: (data) => (data === null ? null : undefined) },
    title: () => ({ en: en.changes, zh: zh.changes }),
  });
  ctx.miniSlots.inject('panel.tab', () =>
    ctx.miniSlots.register(
      {
        name: 'panel.tab',
        key: 'git-diff.changes',
        inject: () => ({
          keyedHooks: { result: readChanges.source },
          refresh: readChanges.refresh,
          open: (scope: string, path: string, signal: AbortSignal) => {
            if (!signal.aborted) diff.open({ owner: scope, key: path, data: path });
          },
        }),
        locale: 'git',
      },
      function Changes({ scope, active, signal, useResult, refresh, open, t, formatError }) {
        const descriptor = { scope, data: null };
        return (
          <Inspection
            title={t('changes')}
            result={useResult(active ? descriptor : undefined, (value) => value)}
            refresh={() => refresh(descriptor)}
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
                      variant="ghost"
                      className={css['git-change']!}
                      title={path}
                      onClick={() => open(scope, path, signal)}
                    >
                      <FileTypeIcon path={path} />
                      <PathLabel path={path} />
                      <span className={css['git-status']!} title={summary}>
                        {status}
                      </span>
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
    ),
  );

  tabs.contribute('changes', {
    title: { en: en.changes, zh: zh.changes },
    icon: 'list-checks',
    description: { en: en.inspect, zh: zh.inspect },
    order: 10,
    open: (workspaceId) => changes.open({ owner: workspaceId, key: 'changes', data: null }),
  });
}

export default { inject: ['miniTabs', 'miniSlots', 'miniProjections', 'locale'], apply: setup };
