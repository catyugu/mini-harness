import { shutdownEndpoint } from '@mini-harness/transport/client-bootstrap';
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
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Context } from 'mini-harness/cordis';
import { errorStatus, HttpError, type GatewayRequest } from '@mini-harness/transport/routes';
import { json } from '@mini-harness/transport/http';
import { compiledBrowserPath, distribution, distributionManifest } from './browser-assets.ts';

declare module 'mini-harness/cordis' {
  interface Events {
    'web/theme'(): 'system' | 'light' | 'dark' | undefined;
  }
}

const WEB_DIR = fileURLToPath(new URL('./assets/', import.meta.url));
const assets = new Map([
  ['index.html', 'text/html'],
  ['startup.css', 'text/css'],
  ['logo.svg', 'image/svg+xml'],
  ['manifest.webmanifest', 'application/manifest+json'],
  ['icon-192.png', 'image/png'],
  ['icon-512.png', 'image/png'],
  ['favicon.ico', 'image/x-icon'],
]);

const browserMime = new Map([
  ['.js', 'text/javascript'],
  ['.woff2', 'font/woff2'],
]);
const symbols = 'packages/client/ui-components/src/browser/symbols/';
for (const area of ['packages', 'vendor']) {
  for (const file of readdirSync(join(distribution, area), { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || /\.(?:test|spec)\.js$/.test(file.name)) continue;
    const path = relative(distribution, join(file.parentPath, file.name)).split(sep).join('/');
    const mime =
      browserMime.get(extname(path)) ??
      (path === symbols + 'symbol-icon-theme.json'
        ? 'application/json'
        : path.startsWith(symbols + 'icons/') && extname(path) === '.svg'
          ? 'image/svg+xml'
          : undefined);
    if (mime && (area === 'vendor' ? path.endsWith('.js') : compiledBrowserPath.test(path)))
      assets.set(path, mime);
  }
}

const { exports: publicModules } = JSON.parse(readFileSync(distributionManifest, 'utf8')) as {
  exports: Record<string, string | { default: string }>;
};
const reactImports: Record<string, string> = JSON.parse(
  readFileSync(join(distribution, 'vendor/react/imports.json'), 'utf8'),
);
const importMap = {
  imports: {
    ...Object.fromEntries(
      Object.entries(publicModules).flatMap(([name, target]) => {
        const path = (typeof target === 'string' ? target : target.default).slice(2);
        return assets.has(path) ? [['mini-harness' + name.slice(1), '/' + path]] : [];
      }),
    ),
    ...reactImports,
    typebox: '/vendor/typebox/typebox.js',
    'typebox/value': '/vendor/typebox/value.js',
    '@earendil-works/pi-ai/providers/model-schema': '/vendor/typebox/pi-model-schema.js',
    '@earendil-works/pi-ai/providers/compat-schema': '/vendor/typebox/pi-compat-schema.js',
  },
};

function authorize(request: IncomingMessage, token: string) {
  const auth = request.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return false;
  const expected = Buffer.from(token);
  const supplied = Buffer.from(auth.slice(7));
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function openAsset(path: string) {
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (!before?.isFile() || before.nlink !== 1 || relative(path, realpathSync(path)))
    throw new HttpError('not_found', 'Not found');
  const fd = openSync(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  try {
    const opened = fstatSync(fd);
    const after = lstatSync(path);
    if (
      !after.isFile() ||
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

export function webServer(ctx: Context, token: () => string, shutdown: () => void) {
  const routes = ctx.harnessRoutes;
  routes.register(shutdownEndpoint, (_, { response }) => {
    response.once('finish', shutdown);
    return { pid: process.pid };
  });
  const upgrades = ctx.harnessUpgrades;
  const gateway = ctx.harnessGateway;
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
        let requested: string;
        try {
          requested = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
        } catch {
          throw new HttpError('invalid_input', 'Invalid URL encoding');
        }
        const extension = gateway.asset(pathname);
        const mime = extension?.mime ?? assets.get(requested);
        if (!mime) throw new HttpError('not_found', 'Not found');
        const path =
          extension?.path ??
          (requested.startsWith('packages/') || requested.startsWith('vendor/')
            ? join(distribution, requested)
            : join(WEB_DIR, requested));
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
          const page = readFileSync(path, 'utf8')
            .replace('<html lang="en">', '<html lang="en"' + themeAttribute + '>')
            .replace('EDITOR_STYLE_NONCE', nonce)
            .replace(
              '<!-- MINI_HARNESS_IMPORT_MAP -->',
              '<script type="importmap" nonce="' + nonce + '">' + JSON.stringify(importMap) + '</script>',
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
        const opened = extension ? openAsset(path) : undefined;
        const size = opened?.size ?? statSync(path).size;
        const stream = req.method === 'HEAD' ? undefined : createReadStream(path, { fd: opened?.fd });
        if (stream) {
          stream.on('error', (error) => res.destroy(error));
          res.once('close', () => stream.destroy());
        } else if (opened) closeSync(opened.fd);
        res.writeHead(200, {
          'Content-Type': mime + '; charset=utf-8',
          'Content-Length': size,
          'Cache-Control': 'no-cache',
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
