import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { parse } from 'yaml';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import { createFixturePaths, createMockProvider } from './mock-provider.ts';

function webProfileFile(paths: { home: string }) {
  return join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
}

function readProfile(paths: { home: string }) {
  return parse(readFileSync(webProfileFile(paths), 'utf8')) as Array<
    ProfileEntry & { insert?: ProfileEntry[] }
  >;
}

export function readWebProfile(paths: { home: string }) {
  const patches = readProfile(paths);
  return { configuration: (id: string) => [...patches].reverse().find((item) => item.id === id)?.config };
}

export function addWebProfileEntries(
  paths: { home: string },
  patches: Array<Partial<ProfileEntry> & { insert?: ProfileEntry[] }>,
) {
  writeJson(webProfileFile(paths), [...readProfile(paths), ...patches]);
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}

async function startHost(paths: ReturnType<typeof createFixturePaths>['paths'], selected: number) {
  const child: ChildProcess = spawn(
    process.execPath,
    [resolve('dist/bin/mini-harness.js'), '--no-open', '--cwd', paths.cwd, '--port', String(selected)],
    {
      env: { ...process.env, MINI_HARNESS_HOME: paths.home },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => resolve());
  });
  let output = '';
  child.stdout?.on('data', (data) => {
    output += data.toString();
  });
  child.stderr?.on('data', (data) => {
    output += data.toString();
  });
  const pidPath = join(paths.home, 'server.json');
  for (let attempt = 0; attempt < 200; attempt++) {
    if (existsSync(pidPath)) {
      const info = JSON.parse(readFileSync(pidPath, 'utf8'));
      const token = /#token=([a-f0-9]{64})/.exec(output)?.[1];
      if (info.pid === child.pid && token) {
        return {
          url: info.url as string,
          token,
          async stop() {
            if (child.exitCode !== null || child.signalCode !== null) return closed;
            const controller = new AbortController();
            const timer = setTimeout(
              () => controller.abort(new Error('mini-harness shutdown timed out')),
              5000,
            );
            try {
              const response = await fetch(info.url + '/api/shutdown', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + token },
                signal: controller.signal,
              });
              await response.arrayBuffer();
              if (!response.ok) throw new Error('mini-harness shutdown returned ' + response.status);
              await Promise.race([
                closed,
                new Promise<never>((_, reject) => {
                  if (controller.signal.aborted) reject(controller.signal.reason);
                  else
                    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
                      once: true,
                    });
                }),
              ]);
            } catch (error) {
              if (child.exitCode !== null || child.signalCode !== null) return closed;
              child.kill('SIGTERM');
              await closed;
              throw error;
            } finally {
              clearTimeout(timer);
            }
          },
        };
      }
    }
    if (child.exitCode !== null) throw new Error('mini-harness exited before it was ready: ' + output);
    await new Promise((done) => setTimeout(done, 100));
  }
  child.kill('SIGTERM');
  throw new Error('mini-harness did not start: ' + output);
}

/**
 * Two workers can choose the same free port between probing and binding. When the child exits
 * before it is ready, probe again with a new port; an explicitly requested port is a restart
 * contract and gets one attempt.
 */
export async function startIsolatedHost(
  paths: ReturnType<typeof createFixturePaths>['paths'],
  port?: number,
) {
  if (port !== undefined) return startHost(paths, port);
  const attempts = 5;
  for (let attempt = 1; ; attempt++) {
    const selected = await availablePort();
    try {
      return await startHost(paths, selected);
    } catch (error) {
      if (attempt >= attempts || !String(error).includes('exited before it is ready')) throw error;
    }
  }
}

/** Absorb one-time startup before the test's own waits, so default assertion windows stay short. */
export async function openApp(page: Page, host: { url: string; token: string }) {
  const changes = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/changes' && response.ok(),
    { timeout: 20000 },
  );
  await page.goto(host.url + '/#token=' + host.token);
  await changes;
  await expect(page.locator('#viewRoot > *')).not.toHaveCount(0, { timeout: 20000 });
}

/**
 * A settings update refreshes the client graph and can close the connection that carried the
 * patch; the host also closes idle keep-alive connections after five seconds. The patch is
 * idempotent, so a short-lived client retries at most once on a reset instead of failing.
 */
export async function patchSettings(host: { url: string; token: string }, patches: unknown) {
  const maxRetries = 1;
  for (let attempt = 0; ; attempt++) {
    const context = await playwrightRequest.newContext();
    try {
      const response = await context.patch(host.url + '/api/settings', {
        headers: { Authorization: 'Bearer ' + host.token },
        data: { patches },
      });
      expect(response.ok()).toBe(true);
      return response;
    } catch (error) {
      if (attempt >= maxRetries || !/ECONNRESET|socket hang up/.test(String(error))) throw error;
    } finally {
      await context.dispose();
    }
  }
}

/**
 * The first answer of a session whose provider configuration differs from the default includes
 * the run, session and model-stream setup. Tests use this only on that first answer assertion.
 */
export const firstAnswerTimeout = { timeout: 15000 };

export const settingsSection = (page: Page, name: string, navigation = 'Settings sections') =>
  page.getByRole('navigation', { name: navigation, exact: true }).getByRole('button', { name, exact: true });
export const modelButton = (page: Page) => page.getByRole('button', { name: /^(Choose model|Model: )/ });
export const modelSearch = (page: Page) => page.getByRole('combobox', { name: 'Search models' });
export const suggestions = (page: Page) => page.getByRole('listbox', { name: 'Input suggestions' });

export async function chooseModel(page: Page, query: string) {
  await modelButton(page).click();
  await page.getByRole('menu', { name: 'Choose model', exact: true }).locator('[data-model-root]').click();
  const models = page.getByRole('menu', { name: 'Configured models', exact: true });
  await expect(models).toBeVisible();
  const search = modelSearch(page);
  if (await search.count()) {
    await search.fill(query);
    await expect(models.getByRole('menuitemradio')).toHaveCount(1);
    await search.press('Enter');
  } else {
    const choice = models.getByRole('menuitemradio').filter({ hasText: query });
    await expect(choice).toHaveCount(1);
    await choice.click();
  }
  await expect(models).toHaveCount(0);
}

export async function expectInViewport(
  panel: ReturnType<Page['locator']>,
  viewport: { width: number; height: number },
) {
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  const bounds = await panel.boundingBox();
  if (!bounds) throw new Error('Expected panel bounding box');
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
}

type BrowserSetup = {
  reply?: Parameters<typeof createMockProvider>[0];
  prepare?(paths: ReturnType<typeof createFixturePaths>['paths'], root: string): void | Promise<void>;
};

async function launchBrowser({ reply, prepare }: BrowserSetup = {}) {
  const mock = await createMockProvider(reply);
  let directory: string | undefined;
  let host: Awaited<ReturnType<typeof startIsolatedHost>> | undefined;
  const close = async () => {
    try {
      await host?.stop();
    } finally {
      try {
        await mock.close();
      } finally {
        if (directory) rmSync(directory, { recursive: true, force: true });
      }
    }
  };
  try {
    const { paths, root } = createFixturePaths(mock.url);
    directory = root;
    await prepare?.(paths, root);
    const server = (host = await startIsolatedHost(paths));
    return { mock, paths, root, host: server, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export const browserTest = test.extend<{
  launch: (setup?: BrowserSetup) => Promise<Awaited<ReturnType<typeof launchBrowser>>>;
}>({
  launch: async ({}, use) => {
    const active: Awaited<ReturnType<typeof launchBrowser>>[] = [];
    try {
      await use(async (setup) => {
        const fixture = await launchBrowser(setup);
        active.push(fixture);
        return fixture;
      });
    } finally {
      await Promise.all(active.reverse().map((fixture) => fixture.close()));
    }
  },
});
