import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { parse } from 'yaml';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeJson } from '@mini-harness/file-io';
import { waitFor } from '@mini-harness/abort-wait';
import type { PatchOptions } from '@mini-harness/cordis-include';
import { createFixturePaths, createMockProvider, fixtureProfileFile } from './mock-provider.ts';

function readProfile(paths: { home: string }) {
  return parse(readFileSync(fixtureProfileFile(paths.home), 'utf8')) as PatchOptions[];
}

export function readWebProfile(paths: { home: string }) {
  const patches = readProfile(paths);
  return { configuration: (id: string) => [...patches].reverse().find((item) => item.id === id)?.config };
}

export function addWebProfileEntries(paths: { home: string }, patches: PatchOptions[]) {
  writeJson(fixtureProfileFile(paths.home), [...readProfile(paths), ...patches]);
}

export async function startIsolatedHost(paths: ReturnType<typeof createFixturePaths>['paths'], port = 0) {
  const child: ChildProcess = spawn(
    process.execPath,
    [resolve('dist/bin/mini-harness.js'), 'web', '--cwd', paths.cwd, '--no-open', '--port', String(port)],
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
  for (const stream of [child.stdout, child.stderr])
    stream?.on('data', (data) => {
      output += data.toString();
    });
  for (let attempt = 0; attempt < 200; attempt++) {
    const listening = /mini-harness listening at (http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/.exec(
      output,
    );
    if (listening) {
      const url = listening[1]!;
      const token = listening[2]!;
      return {
        url: url,
        token,
        async stop() {
          if (child.exitCode !== null || child.signalCode !== null) return closed;
          const signal = AbortSignal.timeout(5000);
          try {
            const response = await fetch(url + '/api/shutdown', {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + token },
              signal,
            });
            await response.arrayBuffer();
            if (!response.ok) throw new Error('mini-harness shutdown returned ' + response.status);
            await waitFor(closed, signal);
          } catch (error) {
            if (child.exitCode !== null || child.signalCode !== null) return closed;
            child.kill('SIGTERM');
            await closed;
            throw error;
          }
        },
      };
    }
    if (child.exitCode !== null) throw new Error('mini-harness exited before it was ready: ' + output);
    await new Promise((done) => setTimeout(done, 100));
  }
  child.kill('SIGTERM');
  throw new Error('mini-harness did not start: ' + output);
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
  await search.fill(query);
  await expect(models.getByRole('menuitemradio')).toHaveCount(1);
  await search.press('Enter');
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
