import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { DomainError } from '@mini-harness/platform/errors';
import { writeJson } from '@mini-harness/platform/json';
import { webServer } from './server.ts';

const openedPorts = new WeakMap<Context['harnessLaunch'], number>();

const plugin: Plugin.Object = {
  inject: [
    'harnessState',
    'harnessLaunch',
    'harnessWebToken',
    'harnessRoutes',
    'harnessUpgrades',
    'harnessProfile',
    'harnessLoader',
    'harnessChanges',
  ],
  provide: ['harnessWeb', 'harnessNetwork'],
  async apply(ctx: Context, config: { port?: number }) {
    ctx.on('internal/update', () => {
      throw new DomainError('conflict', 'Changing HTTP server configuration requires a Profile restart');
    });
    const launch = ctx.harnessLaunch;
    const paths = ctx.harnessState.paths;
    const web = webServer(ctx, () => ctx.harnessWebToken(), launch.shutdown);
    ctx.provide('harnessWeb', web);
    ctx.on('harness/status', () => {
      const address = web.server.address();
      if (!address || typeof address === 'string') return;
      return `at http://127.0.0.1:${address.port}/#token=${web.token}`;
    });
    let published = false;
    ctx.effect(() => async () => {
      try {
        await web.close();
      } finally {
        if (published) rmSync(paths.pid, { force: true });
      }
    });
    async function listen(port: number) {
      try {
        const listening = await web.listen(port);
        const url = 'http://127.0.0.1:' + listening;
        writeJson(paths.pid, { pid: process.pid, url, startedAt: new Date().toISOString() });
        published = true;
        return url;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
          throw new Error('The requested HTTP port is already in use. Choose another with --port.');
        throw error;
      }
    }

    const previous = openedPorts.get(launch);
    if (previous !== undefined) {
      await listen(previous);
      return;
    }

    ctx.on('harness/open', async () => {
      if (!launch.interactive) return;
      const { values } = parseArgs({
        args: [...(launch.args ?? [])],
        options: {
          help: { type: 'boolean', short: 'h' },
          port: { type: 'string' },
          'no-open': { type: 'boolean' },
          'reset-token': { type: 'boolean' },
        },
      });
      if (values.help) {
        console.log(`Web options:
  --port <number>  Listen port (default 3837)
  --no-open        Do not open a browser
  --reset-token    Replace the stored browser credential`);
        launch.shutdown();
        return;
      }
      const port = values.port === undefined ? (config.port ?? 3837) : Number(values.port);
      const open = !launch.detached && !values['no-open'];
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
      const token = ctx.harnessWebToken(values['reset-token']);
      const url = await listen(port);
      openedPorts.set(launch, port);
      const address = url + '/#token=' + token;
      if (launch.detached) {
        console.log('mini-harness listening at ' + url);
        launch.announce?.(address);
      } else (launch.announce ?? console.log)('mini-harness listening at ' + address);
      if (open) {
        let command = 'xdg-open';
        if (process.platform === 'win32') command = 'rundll32';
        else if (process.platform === 'darwin') command = 'open';
        const child = spawn(
          command,
          process.platform === 'win32' ? ['url.dll,FileProtocolHandler', address] : [address],
          { stdio: 'ignore', detached: true, windowsHide: true },
        );
        child.on('error', () => {});
        child.unref();
      }
    });
  },
};

export default plugin;

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessWeb: ReturnType<typeof webServer>;
  }
}
