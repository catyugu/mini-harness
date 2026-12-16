import {
  bootstrapEndpoint,
  shutdownEndpoint,
  type BrowserProfile,
} from '@mini-harness/transport/client-bootstrap';
import { profileDirectory } from '@mini-harness/platform/paths';
import { DomainError } from '@mini-harness/platform/errors';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  openSync,
  lstatSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { extname, join, relative } from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Context, Fiber } from '@mini-harness/cordis';
import { errorStatus, HttpError, type GatewayRequest } from '@mini-harness/transport';
import { json } from '@mini-harness/transport/http';
import { isDeepStrictEqual } from 'node:util';
import { PROFILE_PATCH_FILENAME } from '@mini-harness/cordis-include';
import {
  browserBuild,
  browserPublication,
  matchesAsset,
  mimeTypes,
  publicPath,
  publicRoot,
  type PublishedAsset,
} from './browser-assets.ts';

declare module '@mini-harness/cordis' {
  interface Events {
    'web/theme'(): 'system' | 'light' | 'dark' | undefined;
  }
}

function authorize(request: IncomingMessage, token: string) {
  const auth = request.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return false;
  const expected = Buffer.from(token);
  const supplied = Buffer.from(auth.slice(7));
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function openAsset(path: string, published?: PublishedAsset) {
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (
    !before?.isFile() ||
    before.nlink !== 1 ||
    relative(path, realpathSync(path)) ||
    (published && !matchesAsset(before, published))
  )
    throw new HttpError('not_found', 'Not found');
  const fd = openSync(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  try {
    const opened = fstatSync(fd);
    const after = lstatSync(path);
    if (
      !after.isFile() ||
      opened.nlink !== 1 ||
      (published && !matchesAsset(opened, published)) ||
      opened.ino !== after.ino ||
      opened.dev !== after.dev ||
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.size !== before.size ||
      relative(path, realpathSync(path))
    )
      throw new HttpError('not_found', 'Not found');
    return { fd, size: opened.size };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export function webServer(
  ctx: Context,
  token: () => string,
  shutdown: () => void,
  libraries: readonly string[] = [],
) {
  const routes = ctx.harnessRoutes;
  routes.register(shutdownEndpoint, (_, { response }) => {
    response.once('finish', shutdown);
    return { pid: process.pid };
  });
  const upgrades = ctx.harnessUpgrades;
  const profile = join(
    profileDirectory(ctx.harnessLaunch.profile, ctx.harnessState.paths),
    PROFILE_PATCH_FILENAME,
  );
  const build = browserBuild(profile, libraries);
  const bootstrapUrl = build.imports['@catyugu/mini-harness/web-app/bootstrap'];
  if (!bootstrapUrl) throw new Error('Missing browser bootstrap');
  const importMap = JSON.stringify({ imports: build.imports }).replaceAll('<', '\\u003c');
  const sharedStyles = [...build.styles]
    .map((url) => '<link data-shell-style rel="stylesheet" href="' + url + '">')
    .join('');
  const epoch = randomUUID();
  const { harnessLoader: loader, harnessChanges: changes } = ctx;
  const signal = ctx.fiber.signal;
  let publication = browserPublication(ctx, build);
  let queued = false;
  function refresh(graphSettled = false) {
    if (loader.reconciling || signal.aborted) return;
    const next = browserPublication(ctx, build);
    const changed = !isDeepStrictEqual(publication.bootstrap, next.bootstrap);
    publication = next;
    if (changed || graphSettled) changes.invalidate('plugins');
  }
  function refreshAfterStatus(fiber: Fiber) {
    let owner = fiber;
    while (!owner.entry && owner.runtime) owner = owner.parent.fiber;
    const id = owner.entry?.options.id;
    if (queued || loader.reconciling || id === undefined) return;
    if (!ctx.harnessProfile.entries().some((entry) => entry.id === id)) return;
    scheduleRefresh();
  }
  function scheduleRefresh() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      refresh();
    });
  }
  changes.register('plugins');
  ctx.on('internal/status', refreshAfterStatus, { global: true });
  ctx.on('transport/services-changed', scheduleRefresh);
  ctx.on('loader/settled', () => refresh(true));
  routes.register(
    bootstrapEndpoint,
    (): BrowserProfile => ({
      ...publication.bootstrap,
      epoch,
      revision: changes.snapshot().revisions.plugins ?? 0,
    }),
  );

  ctx.provide('harnessNetwork', {
    async forward(req, res, access) {
      if (access.signal.aborted) {
        res.destroy();
        return;
      }
      const abort = () => {
        res.destroy();
      };
      access.signal.addEventListener('abort', abort, { once: true });
      res.once('close', () => access.signal.removeEventListener('abort', abort));
      await route(req, res, access);
    },
  });
  const route = async (req: IncomingMessage, res: ServerResponse, remote?: GatewayRequest): Promise<void> => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;
      if (remote) {
        const origin = new URL(remote.origin);
        if (req.headers.host !== origin.host || (req.headers.origin && req.headers.origin !== origin.origin))
          throw new HttpError('forbidden', 'Origin not allowed');
      }
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD')
          return json(res, 405, { error: 'Method not allowed' });
        const requested = pathname === '/' ? 'index.html' : pathname.slice(1);
        if (!publicPath(requested) || (req.url ?? '/').split('?')[0] !== pathname)
          throw new HttpError('not_found', 'Not found');
        const extension = publication.assets.get(pathname);
        if (requested.startsWith('plugin-assets/') && !extension)
          throw new HttpError('not_found', 'Not found');
        const path = extension?.path ?? join(publicRoot, requested);
        const mime = mimeTypes.get(extname(path));
        if (!mime) throw new HttpError('not_found', 'Not found');
        const opened = openAsset(path, extension);
        const nonce = requested === 'index.html' ? randomBytes(18).toString('base64') : undefined;
        const csp =
          "default-src 'self'; script-src 'self'" +
          (nonce ? " 'nonce-" + nonce + "'" : '') +
          "; style-src 'self'" +
          (nonce ? " 'nonce-" + nonce + "'" : '') +
          "; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
        if (nonce) {
          const theme = ctx.bail('web/theme');
          const themeAttribute = theme === 'light' || theme === 'dark' ? ' data-theme="' + theme + '"' : '';
          let template: string;
          try {
            template = readFileSync(opened.fd, 'utf8');
          } finally {
            closeSync(opened.fd);
          }
          const page = template
            .replace('<html lang="en">', '<html lang="en"' + themeAttribute + '>')
            .replace('EDITOR_STYLE_NONCE', nonce)
            .replace('BOOTSTRAP_URL', bootstrapUrl)
            .replace('<!-- MINI_HARNESS_SHARED_STYLES -->', sharedStyles)
            .replace(
              '<!-- MINI_HARNESS_IMPORT_MAP -->',
              '<script type="importmap" nonce="' + nonce + '">' + importMap + '</script>',
            );
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': Buffer.byteLength(page),
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': csp,
            'Referrer-Policy': 'no-referrer',
          });
          res.end(req.method === 'HEAD' ? undefined : page);
          return;
        }
        const stream = req.method === 'HEAD' ? undefined : createReadStream(path, { fd: opened.fd });
        if (stream) {
          stream.on('error', (error) => res.destroy(error));
          res.once('close', () => stream.destroy());
        } else closeSync(opened.fd);
        res.writeHead(200, {
          'Content-Type': mime + '; charset=utf-8',
          'Content-Length': opened.size,
          'Cache-Control': extension ? 'public, max-age=31536000, immutable' : 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': csp,
          'Referrer-Policy': 'no-referrer',
        });
        if (stream) stream.pipe(res);
        else res.end();
        return;
      }
      if (!remote && !authorize(req, token())) throw new HttpError('unauthorized', 'Unauthorized');
      if (
        !remote &&
        req.method !== 'GET' &&
        req.headers.origin &&
        req.headers.origin !== 'http://' + req.headers.host
      ) {
        throw new HttpError('forbidden', 'Origin not allowed');
      }
      if (remote && pathname === shutdownEndpoint.path)
        throw new HttpError('forbidden', 'Shutdown requires local access');
      const result = routes.dispatch(req, res, url);
      if (result) return await result;
      throw new HttpError('not_found', 'Not found');
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (error instanceof DomainError) {
        if (res.headersSent) {
          res.end();
          return;
        }
        return json(res, errorStatus[error.code], { code: error.code, error: error.message });
      }
      ctx.logger.error(
        'HTTP %s failed: %s',
        req.method,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
      if (res.headersSent) {
        res.end();
        return;
      }
      json(res, 500, { code: 'internal_error', error: 'Internal server error' });
    }
  };
  const server = createServer((req, res) => {
    void route(req, res);
  });
  server.on('upgrade', (request, socket, head) => {
    const reject = (status: string) => socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\n\r\n');
    if (!authorize(request, token())) {
      reject('401 Unauthorized');
      return;
    }
    if (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) {
      reject('403 Forbidden');
      return;
    }
    if (request.method !== 'GET' || request.headers.upgrade?.toLowerCase() !== 'websocket') {
      reject('400 Bad Request');
      return;
    }
    if (!upgrades.dispatch((request.url ?? '').replace(/\?.*$/, ''), request, socket, head))
      reject('404 Not Found');
  });
  let closing: Promise<void>;
  return {
    server,
    get token() {
      return token();
    },
    async listen(port: number) {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      return (server.address() as AddressInfo).port;
    },
    close() {
      if (closing) return closing;
      const closed = new Promise<void>((done) => server.close(() => done()));
      upgrades.close();
      server.closeAllConnections();
      return (closing = closed);
    },
  };
}
