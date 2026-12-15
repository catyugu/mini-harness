import type { Context, Plugin } from '@mini-harness/cordis';
import { spawn } from 'node:child_process';
import type { CliDeclaration } from '@mini-harness/profile';
import { DomainError } from '@mini-harness/platform/errors';
import { assertData, type profileEntries } from '@mini-harness/cordis-include/profile';
import { defineConfig } from '@mini-harness/platform/config';
import { Check, Type, type Static } from '@mini-harness/transport/endpoint';
import { webServer } from './server.ts';

const openedPorts = new WeakMap<Context['harnessLaunch'], number>();

const defaultPort = 3837;
const schema = Type.Object({
  port: Type.Union([Type.Literal(0), Type.Integer({ minimum: 1024, maximum: 65535 })], {
    default: defaultPort,
  }),
  libraries: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
});

export const cli: CliDeclaration = {
  options: {
    port: {
      type: 'string',
      value: 'number',
      description: 'Listen port (default ' + defaultPort + '; 0 selects an OS-assigned port)',
    },
    detached: { type: 'boolean', description: 'Run independently of the terminal' },
    'no-open': { type: 'boolean', description: 'Do not open a browser' },
  },
  validate({ port }) {
    if (
      port !== undefined &&
      (typeof port !== 'string' || !/^\d+$/.test(port) || !Check(schema.properties.port, Number(port)))
    )
      return 'Invalid port';
  },
};

function validateWebEntries(entries: ReturnType<typeof profileEntries>) {
  for (const { id, runtime, declaration } of entries) {
    if (runtime !== 'browser') continue;
    const { group, disabled, inject, isolate, intercept, config } = declaration;
    if (group || inject || isolate || intercept || (disabled != null && typeof disabled !== 'boolean'))
      throw new DomainError('invalid_input', 'Web entry requires a module and data configuration: ' + id);
    assertData(config);
  }
}

export interface WebPort {
  readonly token: string;
  listen(port: number): Promise<number>;
}

const plugin: Plugin.Object = {
  Config: defineConfig(schema),
  inject: [
    'harnessLaunch',
    'harnessState',
    'harnessWebToken',
    'harnessRoutes',
    'harnessUpgrades',
    'harnessProfile',
    'harnessLoader',
    'harnessChanges',
  ],
  provide: ['harnessWeb', 'harnessNetwork'],
  async apply(ctx: Context, config: Static<typeof schema>) {
    ctx.on('internal/update', () => {
      throw new DomainError('conflict', 'Changing HTTP server configuration requires a Profile restart');
    });
    ctx.on('profile/validate', validateWebEntries);
    const launch = ctx.harnessLaunch;
    const web = webServer(ctx, () => ctx.harnessWebToken(), launch.shutdown, config.libraries);
    ctx.provide('harnessWeb', {
      get token() {
        return web.token;
      },
      listen: web.listen,
    });
    ctx.on('harness/status', () => {
      const address = web.server.address();
      if (!address || typeof address === 'string') return;
      return `at http://127.0.0.1:${address.port}/#token=${web.token}`;
    });
    ctx.effect(() => () => web.close());
    async function listen(port: number) {
      try {
        return await web.listen(port);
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

    if (!launch.interactive) return;
    const { values, background } = launch;
    const port = values.port === undefined ? config.port : Number(values.port);
    ctx.on('harness/open', async () => {
      const listening = await listen(port);
      openedPorts.set(launch, listening);
      const url = 'http://127.0.0.1:' + listening;
      const address = url + '/#token=' + web.token;
      console.log('mini-harness listening at ' + (background ? url : address));
      if (background || values['no-open']) return;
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
    });
  },
};

export default plugin;

declare module '@mini-harness/cordis' {
  interface Context {
    harnessWeb: WebPort;
  }
}
