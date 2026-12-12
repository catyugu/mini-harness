import { Context, Service } from '@catyugu/mini-harness/cordis';
import { wait, AuthenticationError } from './http.ts';
import { call, stream } from './remote.ts';
import { browserModules } from './modules.ts';
import { BrowserProjections } from './projections.ts';
import { bootstrapEndpoint, type BrowserProfile } from '@mini-harness/transport/client-bootstrap';
import { changesEndpoint } from '@mini-harness/transport/projection-notice';
import { createNotifier } from './observable.ts';

/** A hash-only navigation does not reload ESM modules. Recover by reloading with the new credential. */
function acceptTokenFromUrl() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  if (!token) return false;
  const changed = sessionStorage.getItem('mini-harness-token') !== token;
  sessionStorage.setItem('mini-harness-token', token);
  history.replaceState(null, '', location.pathname + location.search);
  return changed;
}

function showAuthenticationError(error: AuthenticationError, ctx: Context) {
  const status = document.getElementById('startupStatus');
  if (!status) return;
  status.hidden = false;
  status.textContent = ctx.get('locale')?.formatError(error) ?? error.message;
}

async function observe(ctx: Context, projections: BrowserProjections, signal: AbortSignal) {
  let backoff = 300;
  while (!signal.aborted) {
    try {
      const connectedAt = performance.now();
      for await (const event of stream(changesEndpoint, {}, signal)) await projections.dispatch(event);
      if (performance.now() - connectedAt > 10000) backoff = 300;
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof AuthenticationError) {
        showAuthenticationError(error, ctx);
        break; // A stale token will not heal through connection retries.
      }
      // Transient disconnections retry with a complete revision snapshot.
    }
    await wait(backoff, signal);
    backoff = Math.min(5000, backoff * 2);
  }
}

async function boot() {
  const ctx = new Context();
  const signal = ctx.fiber.signal;
  const report = (error: Error) => ctx.emit('browser/error', error);
  const projections = new BrowserProjections((domain, error) => {
    if (error instanceof AuthenticationError) showAuthenticationError(error, ctx);
    else
      report(
        new Error(
          'Could not refresh ' + domain + ': ' + (error instanceof Error ? error.message : String(error)),
        ),
      );
  });
  const modules = browserModules(ctx);

  let currentFailures = new Map<string, string>();
  const failureChanges = createNotifier(signal, (error) => ctx.logger.error(error));
  const applyGraph = async (snapshot: BrowserProfile) => {
    const failures = new Map(await modules.sync(snapshot));
    for (const [id, message] of Object.entries(snapshot.errors ?? {})) {
      failures.set(id, new Error('Browser publication failed: ' + message));
    }
    const nextFailures = new Map(
      [...failures].map(([id, error]) => [id, error instanceof Error ? error.message : String(error)]),
    );
    const changed =
      nextFailures.size !== currentFailures.size ||
      [...nextFailures].some(([id, message]) => currentFailures.get(id) !== message);
    if (changed) {
      currentFailures = nextFailures;
      for (const [id, error] of failures) console.warn('Browser plugin ' + id, error);
      failureChanges.notify();
    }
    return failures;
  };
  ctx.provide('miniProjections', Service.track(projections));
  let latest: { epoch: string; revision: number; applying: ReturnType<typeof applyGraph> } | undefined;
  const apply = (profile: BrowserProfile) => {
    if (latest?.epoch === profile.epoch && latest.revision >= profile.revision) return latest.applying;
    const applying = applyGraph(profile).catch((error) => {
      if (latest?.applying === applying) latest = undefined;
      throw error;
    });
    latest = { epoch: profile.epoch, revision: profile.revision, applying };
    return applying;
  };
  ctx.provide('miniBrowserProfile', {
    apply: (profile: BrowserProfile) =>
      latest && latest.epoch !== profile.epoch ? latest.applying : apply(profile),
    failures: { getSnapshot: () => currentFailures, subscribe: failureChanges.subscribe },
    refresh,
  });
  async function refresh() {
    const epoch = latest?.epoch;
    const profile = await call(bootstrapEndpoint, {}, signal);
    if (latest?.epoch !== epoch && latest?.epoch !== profile.epoch) return;
    const failures = await apply(profile);
    if (failures.size) report(new Error('Browser plugins failed: ' + [...failures.keys()].join(', ')));
  }
  try {
    await refresh();
    ctx.miniProjections.register('plugins', { sync: refresh });
    void ctx.fiber
      .run((signal) => observe(ctx, projections, signal))
      .catch((error) => {
        if (!signal.aborted) report(error);
      });
    window.addEventListener(
      'pagehide',
      (event) => {
        if (!event.persisted) void ctx.fiber.dispose();
      },
      { signal },
    );
  } catch (error) {
    await ctx.fiber.dispose();
    throw error;
  }
}

// Credential recovery is owned by the page, including when boot rejects authentication.
acceptTokenFromUrl();
window.addEventListener('hashchange', () => {
  if (acceptTokenFromUrl()) location.reload();
});

void boot().catch((error: Error) => {
  const status = document.getElementById('startupStatus');
  if (!status) return;
  status.hidden = false;
  status.textContent = error.message;
});
