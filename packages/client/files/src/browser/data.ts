import type { Context } from 'mini-harness/cordis';
import type { DirectoryScope } from '@mini-harness/files/tree';
import { fileEndpoints } from '@mini-harness/files/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { Resource, ResourceProvider } from '@mini-harness/ui-runtime/resource';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import type { FileTreeInput, TreeEntry, TreeDirectoryState } from './api.ts';

export async function readDirectory(ctx: Context, scope: DirectoryScope, path: string, signal: AbortSignal) {
  const entries = await remoteCall(
    ctx,
    fileEndpoints.tree,
    {
      id: scope.workspaceId,
      ...(scope.sessionId === undefined ? {} : { sessionId: scope.sessionId }),
      path,
    },
    signal,
  );
  return entries
    .sort((a, b) => Number(b.directory) - Number(a.directory))
    .map(({ name, directory }) => ({
      name,
      directory,
      path: path === '.' ? name : path + '/' + name,
    }));
}
export type DirectoryResource = DirectoryScope &
  ({ path: string; query?: never } | { query: string; path?: never });
export interface NavigatorState {
  readonly open: boolean;
  readonly expanded: readonly string[];
  readonly query: string;
  readonly width: number;
}

/** The files activation owns pane preferences. Last mounted navigator/toggle releases its pane. */
export function panes(ctx: Context) {
  const entries = new Map<string, { state: NavigatorState; refs: number; toggles: Set<HTMLButtonElement> }>();
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  return (owner: Observable<FactoryViewProps<'sidebar.files.navigator.toggle'>>, signal: AbortSignal) => {
    let key = '';
    let toggle: HTMLButtonElement | null = null;
    let entry: { state: NavigatorState; refs: number; toggles: Set<HTMLButtonElement> };
    const notifications = createNotifier(signal, (error) => ctx.logger.error(error));
    const release = () => {
      if (!entry) return;
      if (toggle) entry.toggles.delete(toggle);
      if (--entry.refs === 0) entries.delete(key);
    };
    const sync = () => {
      const { workspaceId, pane, scope } = owner.getSnapshot();
      const next = JSON.stringify([workspaceId, pane, scope.kind === 'session' ? scope.sessionId : null]);
      if (key === next) return;
      release();
      key = next;
      entry = entries.get(key) ?? {
        state: { open: false, expanded: [], query: '', width: 224 },
        refs: 0,
        toggles: new Set(),
      };
      entries.set(key, entry);
      entry.refs++;
      if (toggle) entry.toggles.add(toggle);
      notifications.notify();
    };
    sync();
    const stops = [owner.subscribe(sync), changes.subscribe(notifications.notify)];
    signal.addEventListener(
      'abort',
      () => {
        release();
        for (const stop of stops) stop();
      },
      { once: true },
    );
    return {
      getSnapshot: () => entry.state,
      subscribe: notifications.subscribe,
      toggleRef(node: HTMLButtonElement | null) {
        if (toggle) entry.toggles.delete(toggle);
        toggle = node;
        if (node) entry.toggles.add(node);
      },
      focusToggle() {
        for (const node of entry.toggles)
          if (node.checkVisibility()) {
            node.focus();
            break;
          }
      },
      change(patch: Partial<NavigatorState>) {
        if (signal.aborted) return;
        entry.state = { ...entry.state, ...patch };
        changes.notify();
      },
    };
  };
}

export function directoryView(
  ctx: Context,
  owner: Observable<FactoryViewProps<'sidebar.files.navigator'>>,
  state: Observable<NavigatorState>,
  provider: ResourceProvider<DirectoryResource, TreeEntry[]>,
  signal: AbortSignal,
) {
  const notifications = createNotifier(signal, (error) => ctx.logger.error(error));
  const leases = new Map<string, { lifetime: AbortController; source: Resource<TreeEntry[] | undefined> }>();
  let snapshot: Pick<FileTreeInput, 'entries' | 'directories' | 'expanded'> = {
    entries: [],
    directories: {},
    expanded: [],
  };
  const descriptors = {
    subscribe(listener: () => void) {
      const stops = [owner.subscribe(listener), state.subscribe(listener)];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
  let previous: readonly unknown[] = [];
  const publish = () => {
    const { path } = owner.getSnapshot();
    const { query, expanded } = state.getSnapshot();
    const inputs = [
      path,
      query,
      expanded,
      ctx.locale.getSnapshot().revision,
      ...[...leases.values()].map(({ source }) => source.getSnapshot()),
    ];
    if (
      inputs.length === previous.length &&
      inputs.every((value, index) => Object.is(value, previous[index]))
    )
      return;
    previous = inputs;
    const entries: TreeEntry[] = [];
    const directories: Record<string, TreeDirectoryState> = {};
    for (const [key, { source }] of leases) {
      const { data, error, pending } = source.getSnapshot();
      if (data) entries.push(...data.filter((entry) => path === '.' || entry.path.startsWith(path + '/')));
      directories[key === '@search' ? path : key] = {
        loading: pending && data === undefined,
        ...(error === undefined ? {} : { failure: ctx.locale.formatError(error) }),
        ...(query ? { omitted: 'unmatched' } : {}),
      };
    }
    const visible = new Set(expanded);
    if (query)
      for (const entry of entries) {
        const slash = entry.path.lastIndexOf('/');
        let parent = slash < 0 ? '' : entry.path.slice(0, slash);
        while (parent && parent !== path) {
          visible.add(parent);
          const slash = parent.lastIndexOf('/');
          parent = slash < 0 ? '' : parent.slice(0, slash);
        }
      }
    snapshot = { entries, directories, expanded: [...visible] };
    notifications.notify();
  };
  const sync = () => {
    const props = owner.getSnapshot();
    const { query, expanded, open } = state.getSnapshot();
    const visible = expanded.filter((path) => {
      if (props.path !== '.' && !path.startsWith(props.path + '/')) return false;
      for (let slash = path.lastIndexOf('/'); slash >= 0; slash = path.lastIndexOf('/', slash - 1)) {
        const parent = path.slice(0, slash);
        if (parent === props.path) break;
        if (!expanded.includes(parent)) return false;
      }
      return true;
    });
    const paths = new Set(query ? ['@search'] : [props.path, ...visible]);
    for (const [path, entry] of leases)
      if (!paths.has(path)) {
        entry.lifetime.abort();
        leases.delete(path);
      }
    for (const path of paths) {
      if (!leases.has(path)) {
        const lifetime = new AbortController();
        const source = provider.follow(
          {
            ...descriptors,
            getSnapshot() {
              const { workspaceId, scope } = owner.getSnapshot();
              return {
                workspaceId,
                ...(scope.kind === 'session' ? { sessionId: scope.sessionId } : {}),
                ...(path === '@search' ? { query: state.getSnapshot().query } : { path }),
              };
            },
          },
          AbortSignal.any([signal, lifetime.signal]),
        );
        source.subscribe(publish);
        leases.set(path, { lifetime, source });
      }
      leases.get(path)!.source.setActive(props.active && (props.page === true || open));
    }
    publish();
  };
  sync();
  const stops = [descriptors.subscribe(sync), ctx.locale.subscribe(publish)];
  signal.addEventListener(
    'abort',
    () => {
      for (const stop of stops) stop();
    },
    { once: true },
  );
  return { getSnapshot: () => snapshot, subscribe: notifications.subscribe };
}
