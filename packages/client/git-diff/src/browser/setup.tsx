import './style.css';
import type { ComponentType } from 'react';
import type { Context } from 'mini-harness/cordis';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '@mini-harness/workspaces/path';
import {
  Button,
  DiffBlock,
  FileTypeIcon,
  Icon,
  IconButton,
  PanelHeader,
  type DiffPart,
} from '@mini-harness/ui-components';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { gitEndpoints } from '@mini-harness/git-diff/endpoints';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import type { SlotProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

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

function diffTitle(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return { en: 'Diff: ' + name, zh: '差异：' + name };
}

function setup(ctx: Context) {
  ctx.locale.register('git', { en, zh });
  const { miniTabs: tabs, miniSlots: slots } = ctx;
  function resource<D, T>(
    load: (owner: { workspaceId: string; data: D }, signal: AbortSignal) => Promise<T>,
  ) {
    const provider = createResourceProvider(
      {
        key: (owner: { workspaceId: string; data: D }) => JSON.stringify([owner.workspaceId, owner.data]),
        load,
      },
      ctx.fiber,
      (error) => ctx.logger.error(error),
    );
    ctx.miniProjections.register('files', {
      sync(_revision, reconnect, id) {
        return provider.invalidate((owner) => reconnect || !id || id === owner.workspaceId);
      },
    });
    window.addEventListener(
      'focus',
      () => {
        void provider.invalidate();
      },
      { signal: ctx.fiber.signal },
    );
    return (owner: Observable<RightTabViewProps<D>>, signal: AbortSignal) => {
      const model = provider.follow(
        {
          getSnapshot: () => owner.getSnapshot(),
          subscribe: owner.subscribe,
        },
        signal,
      );
      const activate = () => model.setActive(owner.getSnapshot().active);
      activate();
      const release = owner.subscribe(activate);
      signal.addEventListener('abort', release, { once: true });
      return model;
    };
  }
  const readDiff = resource((owner: { workspaceId: string; data: string }, signal) =>
    remoteCall(ctx, gitEndpoints.diff, { id: owner.workspaceId, path: owner.data }, signal),
  );
  const diff = tabs.register<string>('git-diff.diff', {
    persistence: {
      save: (path) => path,
      restore: (data) => (isCanonicalWorkspacePath(data) ? data : undefined),
    },
    title: diffTitle,
  });
  const Diff = slots.bind(
    (owner: Observable<RightTabViewProps<string>>, signal) => {
      const result = readDiff(owner, signal);
      return { hooks: { result }, refresh: result.refresh };
    },
    ({ data: path, useResult, refresh, t, formatError }) => {
      const result = useResult((value) => value);
      return (
        <section aria-busy={result.pending}>
          <PanelHeader
            title={
              <>
                <FileTypeIcon path={path} />
                {path}
              </>
            }
            actions={
              <IconButton label={t('refreshTitle', { title: path })} name="refresh" onClick={refresh} />
            }
          />
          {result.error !== undefined && <p role="status">{formatError(result.error)}</p>}
          {result.data && <GitDiff {...result.data} t={t} />}
        </section>
      );
    },
    'git',
  );
  // This tab type owns and validates the string payload at the generic layout boundary.
  slots.register('sidebar.right.pane.tab', Diff as ComponentType<SlotProps<'sidebar.right.pane.tab'>>, {
    key: 'git-diff.diff',
  });
  const DiffTitle = slots.bind(
    (_owner: Observable<RightTabViewProps<string>>) => ({}),
    ({ data, text }) => (
      <>
        <FileTypeIcon path={data} />
        {text(diffTitle(data))}
      </>
    ),
    'git',
  );
  slots.register(
    'sidebar.right.pane.tab.title',
    DiffTitle as ComponentType<SlotProps<'sidebar.right.pane.tab.title'>>,
    { key: 'git-diff.diff' },
  );

  const readChanges = resource((owner: { workspaceId: string; data: null }, signal) =>
    remoteCall(ctx, gitEndpoints.changes, { id: owner.workspaceId }, signal),
  );
  const changes = tabs.register<null>('git-diff.changes', {
    persistence: { save: () => null, restore: (data) => (data === null ? null : undefined) },
    title: () => ({ en: en.changes, zh: zh.changes }),
  });
  const Changes = slots.bind(
    (owner: Observable<RightTabViewProps<null>>, signal) => {
      const result = readChanges(owner, signal);
      return {
        hooks: { result },
        refresh: result.refresh,
        open(path: string) {
          if (!signal.aborted) diff.open({ owner: owner.getSnapshot().workspaceId, key: path, data: path });
        },
      };
    },
    ({ useResult, refresh, open, t, formatError }) => {
      const { data, error, pending } = useResult((value) => value);
      return (
        <section aria-busy={pending}>
          <PanelHeader
            title={t('changes')}
            actions={
              <IconButton
                label={t('refreshTitle', { title: t('changes') })}
                name="refresh"
                onClick={refresh}
              />
            }
          />
          {error !== undefined && <p role="status">{formatError(error)}</p>}
          {data?.files.map(({ path: sourcePath, status }) => {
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
                <FileTypeIcon path={path} />
                <span className="ui-fill ui-truncate">{path}</span>
                <code title={summary}>{status}</code>
              </Button>
            );
          })}
          {data && !data.files.length && (data.reason ?? t('noChanges'))}
          {data?.truncated && t('truncatedStatus')}
        </section>
      );
    },
    'git',
  );
  slots.register('sidebar.right.pane.tab', Changes as ComponentType<SlotProps<'sidebar.right.pane.tab'>>, {
    key: 'git-diff.changes',
  });
  slots.register(
    'sidebar.right.tab.guide.entry',
    slots.bind(
      (_owner: Observable<SlotProps<'sidebar.right.tab.guide.entry'>>) => ({}),
      ({ open, t }) => (
        <Button variant="quiet" onClick={open}>
          <Icon name="list-checks" />
          {t('changes')}
          <small>{t('inspect')}</small>
        </Button>
      ),
      'git',
    ),
    {
      key: 'changes',
      metadata: {
        title: { en: en.changes, zh: zh.changes },
        description: { en: en.inspect, zh: zh.inspect },
        open: (workspaceId) => changes.open({ owner: workspaceId, key: 'changes', data: null }),
      },
    },
  );
}

export default { inject: ['miniTabs', 'miniSlots', 'miniProjections', 'locale'], apply: setup };
