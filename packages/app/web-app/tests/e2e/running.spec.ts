import { writeClientFixture, installClientFixture } from '@mini-harness/test-support';
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/file-io';
import type { PatchOptions } from '@mini-harness/cordis-include';
import {
  addWebProfileEntries,
  browserTest as test,
  settingsSection,
  startIsolatedHost,
  openApp,
} from './app.ts';

test('approval countdown follows server timeout with clocks ahead and behind', async ({ page, launch }) => {
  const timeoutMs = 10000;
  const { host } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.role === 'tool' ? 'Continued after approval.' : { tool: 'terminal_open', args: {} },
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'approval', config: { timeoutMs } }]);
    },
  });
  await page.addInitScript((offset) => {
    const wallClock = Date.now;
    Date.now = () => wallClock() + offset;
  }, 3_600_000);
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const countdown = page.locator('[role=timer]');
  const openApproval = async () => {
    await prompt.fill('Request approval');
    await send.click();
    await expect(countdown).toHaveText(/^\d+ s remaining$/);
    return Number.parseInt(await countdown.innerText());
  };
  const initial = await openApproval();
  // The server's deadline starts before the browser receives and renders the approval.
  expect(initial).toBeGreaterThan(0);
  expect(initial).toBeLessThanOrEqual(timeoutMs / 1000);
  await expect.poll(async () => Number.parseInt(await countdown.innerText())).toBeLessThan(initial);
  await expect(countdown).toHaveCount(0, { timeout: timeoutMs + 5000 });
  await page.evaluate(() => {
    const ahead = Date.now;
    Date.now = () => ahead() - 7_200_000;
  });
  const next = await openApproval();
  expect(next).toBeGreaterThan(0);
  expect(next).toBeLessThanOrEqual(timeoutMs / 1000);
  await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  await expect(countdown).toHaveCount(0);
});

test('live Markdown survives reconnection and history remounting, then finalizes from source', async ({
  page,
  launch,
}) => {
  const code = 'const status = "streaming";';
  const opening = [
    '## Beginning of the response',
    'A [reference][details] and inline math $x^2$.',
    ...Array.from({ length: 20 }, (_, index) => 'Streaming paragraph ' + (index + 1)),
    '```js\n' + code + '\n```',
    '[Live file](stream.txt)',
  ].join('\r\n\r\n');
  const ending = '\r\n\r\nFinal paragraph\r\n\r\n[details]: https://example.test/details';

  const { promise: held, resolve: finish } = Promise.withResolvers<void>();
  const { host } = await launch({
    reply: ({ messages }) => {
      const input = messages.at(-1)?.content;
      if (input === 'Repeat Markdown') return opening + ending;
      if (input !== 'Keep working') return 'Independent reply';
      return (async function* () {
        yield opening;
        await held;
        yield ending;
      })();
    },
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, 'stream.txt'), 'Preview during generation');
      const folder = join(paths.plugins, 'stream-observer');
      writeClientFixture(
        folder,
        `
import { jsx } from 'react/jsx-runtime';
export const inject = ['miniSessions', 'miniSelection', 'miniSlots', 'locale'];
export function apply(ctx) {
  const current = ctx.miniSelection.current;
  let retained;
  const retention = new AbortController();
  window.addEventListener('release-retained-session', () => retention.abort(), { once: true, signal: ctx.fiber.signal });
  const retain = () => {
    const session = current.current();
    if (session && !retained) {
      retained = ctx.miniSessions.acquire(session.id, AbortSignal.any([ctx.fiber.signal, retention.signal]));
      document.body.dataset.sharedSession = String(retained === session);
      document.body.dataset.retainedSession = 'active';
      retained.signal.addEventListener('abort', () => { document.body.dataset.retainedSession = 'released'; }, { once: true });
    }
  };
  ctx.effect(() => current.identity.subscribe(retain));
  retain();
  const remove = ctx.miniSlots.inject('conversation.history', () => ctx.miniSlots.register({ name: 'conversation.history', key: 'history', priority: -1, inject: (sessionId) => ({ hooks: { session: ctx.miniSessions.source(sessionId) } }) }, function History({ useSession }) {
    return jsx('div', { 'aria-label': 'Replacement history', children: useSession(value => value?.data?.partial) });
  }));
  window.addEventListener('restore-history', remove, { once: true, signal: ctx.fiber.signal });
  window.addEventListener('replace-composer', () => {
    const restore = ctx.miniSlots.register({ name: 'conversation.editor', select: ({ running }) => running ? true : null, priority: -1 }, function Composer() {
      return jsx('div', { children: 'Replacement composer' });
    });
    window.addEventListener('restore-composer', restore, { once: true, signal: ctx.fiber.signal });
  }, { signal: ctx.fiber.signal });
}
`,
      );
      installClientFixture(paths, 'stream-observer');
      addWebProfileEntries(paths, [
        { insert: [{ id: 'stream-observer', name: 'stream-observer/frontend/browser', runtime: 'browser' }] },
      ]);
    },
  });
  try {
    await page.clock.install();
    await openApp(page, host);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const history = page.getByRole('region', { name: 'Messages' });
    await prompt.fill('Keep working');
    await send.click();
    const replacement = page.getByLabel('Replacement history');
    await expect(replacement).toHaveText(opening);
    let connections = 0;
    let baselines = 0;
    let disconnectIdle = false;
    page.on('request', (request) => {
      if (/\/api\/sessions\/[^/]+\/history$/.test(request.url())) baselines++;
    });
    await page.route(/\/api\/sessions\/[^/]+\/events\?/, async (route) => {
      connections++;
      if (disconnectIdle) {
        disconnectIdle = false;
        return route.abort('connectionreset');
      }
      if (connections === 1) return route.abort('connectionreset');
      if (connections === 2) {
        const id = new URL(route.request().url()).pathname.split('/').at(-2);
        const response = await page.request.get(host.url + '/api/sessions/' + id + '/history', {
          headers: { Authorization: 'Bearer ' + host.token },
        });
        const baseline = await response.json();
        return route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson',
          body:
            JSON.stringify({
              type: 'delta',
              epoch: baseline.epoch,
              sequence: baseline.sequence + 2,
              text: 'MUST NOT APPEAR',
            }) + '\n',
        });
      }
      return route.continue();
    });
    await page.reload();
    await expect(replacement).toHaveText(opening);
    await expect.poll(() => connections).toBeGreaterThan(2);
    await expect.poll(() => baselines).toBeGreaterThan(1);
    await expect(replacement).not.toContainText('MUST NOT APPEAR');
    await page.evaluate(() => window.dispatchEvent(new Event('restore-history')));
    const heading = history.getByRole('heading', { name: 'Beginning of the response' });
    const answers = history.locator('[data-message-role=assistant]');
    const formula = answers.locator('.katex');
    const reference = history.getByRole('link', { name: 'reference', exact: true });
    await expect(heading).toBeVisible();
    await expect(answers).toContainText('$x^2$');
    await expect(formula).toHaveCount(0);
    await expect
      .poll(() =>
        history.evaluate(
          (node) => node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop < 2,
        ),
      )
      .toBe(true);
    const toBottom = page.getByRole('button', { name: 'Back to bottom' });
    await expect(toBottom).toHaveCount(0);
    await history.evaluate((node) => (node.scrollTop = 0));
    await expect(toBottom).toBeInViewport();
    await toBottom.click();
    await expect(toBottom).toHaveCount(0);
    await expect
      .poll(() => history.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
      .toBeLessThan(2);
    await expect(reference).toHaveCount(0);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await answers.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(answers.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    expect(await page.evaluate(async () => (await navigator.clipboard.readText()).trimEnd())).toBe(code);
    await page.clock.fastForward(999);
    await expect(answers.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await page.clock.fastForward(1);
    await expect(answers.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
    await page.clock.resume();
    await history.getByRole('link', { name: 'Live file' }).click();
    await expect(
      page.getByRole('complementary', { name: 'Workspace panel' }).getByText('Preview during generation'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await prompt.fill('Second conversation');
    await send.click();
    await expect(answers).toHaveText('Independent reply');
    await expect(page.locator('body')).toHaveAttribute('data-shared-session', 'true');
    await expect(page.locator('body')).toHaveAttribute('data-retained-session', 'active');
    await page.evaluate(() => window.dispatchEvent(new Event('release-retained-session')));
    await expect(page.locator('body')).toHaveAttribute('data-retained-session', 'released');
    await page.getByRole('button', { name: 'Keep working', exact: true }).click();
    await expect(heading).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    await prompt.fill('Draft during streaming');
    const originalEditor = await prompt.elementHandle();
    await page.evaluate(() => window.dispatchEvent(new Event('replace-composer')));
    await expect(page.getByText('Replacement composer')).toBeVisible();
    await expect(prompt).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('restore-composer')));
    await expect(prompt).toHaveText('Draft during streaming');
    expect(await prompt.evaluate((node, original) => node === original, originalEditor)).toBe(true);
    for (const navigate of [false, true]) {
      const release = Promise.withResolvers<void>();
      await page.route(
        '**/api/sessions/delete',
        async (route) => {
          await release.promise;
          await route.fulfill({ status: 409, json: { error: 'Conversation is busy' } });
        },
        { times: 1 },
      );
      await page.getByRole('button', { name: 'Keep working', exact: true }).hover();
      await page.getByRole('button', { name: 'Delete Keep working', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Delete conversation' })
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      await expect(page.locator('#viewTitle')).toHaveText('New conversation');
      if (navigate) await page.getByRole('button', { name: 'Second conversation', exact: true }).click();
      const response = page.waitForResponse(
        (r) => r.url().endsWith('/api/sessions/delete') && r.status() === 409,
      );
      release.resolve();
      await response;
      await expect(page.locator('#viewTitle')).toHaveText(navigate ? 'Second conversation' : 'Keep working');
      if (navigate) await page.getByRole('button', { name: 'Keep working', exact: true }).click();
      await expect(prompt).toHaveText('Draft during streaming');
    }
    await prompt.fill('');
    finish();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
    await expect(answers).toHaveCount(1);
    await expect(history.getByText('Final paragraph', { exact: true })).toBeVisible();
    await expect(formula).toHaveCount(1);
    await expect(reference).toHaveAttribute('href', 'https://example.test/details');

    const finalHtml = await answers.innerHTML();
    await prompt.fill('Repeat Markdown');
    await send.click();
    await expect(formula).toHaveCount(2);
    expect(await answers.last().innerHTML()).toBe(finalHtml);
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
    const beforeReconnect = connections;
    const beforeBaseline = baselines;
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    disconnectIdle = true;
    await page.getByRole('button', { name: 'Keep working', exact: true }).click();
    await expect.poll(() => connections).toBeGreaterThan(beforeReconnect + 1);
    await expect(page.getByLabel('Session status')).toContainText('Completed');
    await expect(page.locator('#runError')).toBeEmpty();
    expect(baselines).toBe(beforeBaseline + 1);
  } finally {
    finish();
  }
});

test('the composer can queue, stop and interrupt responses without mixing their Markdown', async ({
  page,
  launch,
}) => {
  let finish = () => {};
  let waitingForQueue = false;
  const discardRequest = Promise.withResolvers<void>();
  const stopReceipt = Promise.withResolvers<void>();
  const { host } = await launch({
    reply({ messages }) {
      const input = messages.at(-1)?.content;
      if (input === 'Wait for Stop' || input === 'Wait to interrupt')
        return (async function* () {
          const heading = input === 'Wait for Stop' ? 'Stoppable response' : 'Interrupted response';
          yield '### ' + heading + '\n\n**Visible during generation** and $x^2$.';
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        })();
      if (input === 'New reply') return 'New reply after interruption';
      if (input !== 'Wait for the queue') return 'Queue delivered';
      return new Promise<string>((resolve) => {
        waitingForQueue = true;
        finish = () => resolve('First reply');
      });
    },
  });
  try {
    let subscriptions = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/\/api\/sessions\/[^/]+\/events$/.test(url.pathname)) {
        subscriptions++;
        expect(url.searchParams.has('run')).toBe(false);
      }
    });
    await openApp(page, host);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const setMode = async (value: 'queue' | 'interrupt') => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await settingsSection(page, 'General').click();
      const mode = page.getByRole('button', { name: /^Message sending mode:/ });
      await mode.click();
      await page
        .getByRole('listbox', { name: 'Message sending mode' })
        .getByRole('option', { name: new RegExp('^' + value + '$', 'i') })
        .click();
      await expect(mode).toBeEnabled();
      await page.getByRole('button', { name: 'Close settings' }).click();
    };
    const stop = page.getByRole('button', { name: 'Stop' });
    const answers = page.locator('[data-message-role=assistant]');
    await prompt.fill('Wait for the queue');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => waitingForQueue).toBe(true);
    await expect(stop).toBeVisible();
    await setMode('queue');
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await prompt.fill('Discard this instruction');
    await expect(stop).toHaveCount(0);
    await send.click();
    await expect(stop).toBeVisible();
    const discard = page.getByRole('button', { name: 'Cancel queued message: Discard this instruction' });
    const queueRoute = '**/api/sessions/*/queue/*';
    await page.route(queueRoute, async (route) => {
      await discardRequest.promise;
      await route.continue();
    });
    const discarding = page.waitForRequest((request) => request.method() === 'DELETE');
    await discard.click();
    await discarding;
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await prompt.fill('Independent draft');
    await expect(send).toBeEnabled();
    await page.getByRole('button', { name: 'Wait for the queue', exact: true }).click();
    await expect(discard).toBeVisible();
    await prompt.fill('Continue');
    await expect(send).toBeDisabled();
    discardRequest.resolve();
    await expect(discard).toBeHidden();
    await expect(send).toBeEnabled();
    await page.unroute(queueRoute);
    await page.locator('#composer input[type=file]').setInputFiles({
      name: 'follow-up.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Queue-owned bytes'),
    });
    await send.click();
    await expect(page.getByText('Queue · Continue · follow-up.txt', { exact: true })).toBeVisible();
    const activeSubscription = subscriptions;
    finish();
    await expect(answers).toHaveText(['First reply', 'Queue delivered']);
    await expect(page.getByRole('button', { name: 'Preview follow-up.txt' })).toBeVisible();
    expect(subscriptions).toBe(activeSubscription);
    await expect(page.getByRole('button', { name: /^Message sending mode:/ })).toHaveCount(0);
    await prompt.fill('Wait for Stop');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const stopped = page.getByRole('heading', { name: 'Stoppable response' });
    await expect(stopped).toBeVisible();
    const stoppedTurn = page.locator('[data-message-row=assistant]').filter({ has: stopped });
    await expect(stoppedTurn.getByRole('group', { name: 'Message actions' })).toHaveCount(0);
    await expect(answers.locator('.katex')).toHaveCount(0);
    const stopRoute = '**/api/sessions/*/tasks/*/cancel';
    await page.route(stopRoute, async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await stopReceipt.promise;
      await route.fulfill({ status: 503, json: { error: 'Old conversation stop receipt failed' } });
    });
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'cancelled');
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(prompt).toHaveText('Independent draft');
    await expect(send).toBeEnabled();
    await page.getByRole('button', { name: 'Wait for the queue', exact: true }).click();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'cancelled');
    await prompt.fill('Wait to interrupt');
    await expect(send).toBeDisabled();
    const released = page.waitForEvent('requestfailed', (request) =>
      /\/api\/sessions\/[^/]+\/events\?/.test(request.url()),
    );
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(prompt).toHaveText('Independent draft');
    stopReceipt.resolve();
    await released;
    await page.unroute(stopRoute);
    await expect(
      page.getByRole('status').filter({ hasText: 'Old conversation stop receipt failed' }),
    ).toBeHidden();
    await page.getByRole('button', { name: 'Wait for the queue', exact: true }).click();
    await expect(prompt).toHaveText('Wait to interrupt');
    await expect(send).toBeEnabled();
    await expect(answers.locator('.katex')).toHaveCount(1);
    await expect(stopped).toHaveCount(1);
    await expect(stoppedTurn.getByRole('button', { name: 'Copy message', exact: true })).toBeVisible();
    finish();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const interrupted = page.getByRole('heading', { name: 'Interrupted response' });
    await expect(interrupted).toBeVisible();
    await setMode('interrupt');
    await prompt.fill('New reply');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Run interrupted', { exact: true })).toBeVisible();
    await expect(answers).toHaveCount(5);
    await expect(answers.last()).toHaveText('New reply after interruption');
    await expect(interrupted).toHaveCount(1);
    await expect(
      page
        .locator('[data-message-row=assistant]')
        .filter({ has: interrupted })
        .getByRole('group', { name: 'Message actions' }),
    ).toHaveCount(1);
    await expect(stopped).toHaveCount(1);
  } finally {
    discardRequest.resolve();
    stopReceipt.resolve();
    finish();
  }
});

test('an open tab recovers with a new credential after restart', async ({ page, launch }) => {
  const { host, paths } = await launch();
  await openApp(page, host);
  const composer = page.getByRole('textbox', { name: 'Message' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const answers = page.locator('[data-message-role=assistant]');
  await page.evaluate(() => (location.hash = 'token=invalid-credential'));
  await expect(page.locator('#startupStatus')).toContainText('Session authorization expired');
  await page.evaluate((token) => (location.hash = 'token=' + token), host.token);
  await composer.fill('Before restart');
  await send.click();
  await expect(answers).toHaveText('Mock response');
  const themeConfig = await (
    await page.request.get(host.url + '/api/settings/plugins/theme?target=profile', {
      headers: { Authorization: 'Bearer ' + host.token },
    })
  ).json();
  const changeTheme = await page.request.put(host.url + '/api/settings/plugins/theme', {
    headers: { Authorization: 'Bearer ' + host.token },
    data: { target: 'profile', version: themeConfig.version, config: { appearance: 'light' } },
  });
  expect(changeTheme.ok()).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await host.stop();
  const file = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const profile = parse(readFileSync(file, 'utf8')) as PatchOptions[];
  writeJson(
    file,
    profile.map((entry) => (entry.id === 'theme' ? { ...entry, config: { appearance: 'dark' } } : entry)),
  );
  const restarted = await startIsolatedHost(paths, Number(new URL(host.url).port));
  try {
    expect(restarted.token).not.toBe(host.token);
    await expect(page.locator('#startupStatus')).toContainText('Session authorization expired', {
      timeout: 10000,
    });
    await page.evaluate((token) => (location.hash = 'token=' + token), restarted.token);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await composer.fill('After restart');
    await send.click();
    await expect(answers).toHaveText(['Mock response', 'Mock response']);
    await expect(page.locator('#startupStatus')).toBeHidden();
  } finally {
    await page.close();
    await restarted.stop();
  }
});

test('accepted steering is visible once in history and clearing the queue preserves it', async ({
  page,
  launch,
}) => {
  const held = Promise.withResolvers<void>();
  const { host, mock } = await launch({
    reply({ messages }) {
      if (messages.at(-1)?.content !== 'Start steering') return 'Steering delivered';
      return (async function* () {
        yield 'Working';
        await held.promise;
      })();
    },
  });
  try {
    await openApp(page, host);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const stop = page.getByRole('button', { name: 'Stop' });
    const mode = async (value: 'steer' | 'queue') => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await settingsSection(page, 'General').click();
      const setting = page.getByRole('button', { name: /^Message sending mode:/ });
      await setting.click();
      await page
        .getByRole('listbox', { name: 'Message sending mode' })
        .getByRole('option', { name: new RegExp('^' + value + '$', 'i') })
        .click();
      await expect(setting).toBeEnabled();
      await page.getByRole('button', { name: 'Close settings' }).click();
    };
    await prompt.fill('Start steering');
    await send.click();
    await expect(page.locator('[data-message-role=assistant]')).toHaveText('Working');
    await mode('steer');
    for (const text of ['First steer', 'Second steer']) {
      await prompt.fill(text);
      await expect(stop).toHaveCount(0);
      await send.click();
      await expect(page.locator('[data-message-role=user]').filter({ hasText: text })).toHaveCount(1);
    }
    await expect(page.locator('#queuedMessages')).toBeHidden();
    await prompt.press('Enter');
    await expect(stop).toBeVisible();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'running');
    await mode('queue');
    for (const text of ['Discard first', 'Discard second']) {
      await prompt.fill(text);
      await send.click();
    }
    await page.getByRole('button', { name: 'Clear queue', exact: true }).click();
    await expect(page.locator('#queuedMessages')).toBeHidden();
    await expect(page.locator('[data-message-role=user]')).toHaveText([
      'Start steering',
      'First steer',
      'Second steer',
    ]);
    held.resolve();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'completed');
    await expect(page.locator('[data-message-role=user]')).toHaveText([
      'Start steering',
      'First steer',
      'Second steer',
    ]);
    const messages = mock.requests.at(-1)?.messages;
    expect(JSON.stringify(messages)).toContain('First steer');
    expect(JSON.stringify(messages)).toContain('Second steer');
    expect(JSON.stringify(messages)).not.toContain('Discard first');
  } finally {
    held.resolve();
  }
});

test('terminal indicators acknowledge visible results, persist receipts, and ignore cancellation', async ({
  page,
  launch,
}) => {
  let finish = () => {};
  const { host } = await launch({
    reply({ messages }) {
      const last = messages.at(-1);
      const input = last?.content;
      if (last?.role === 'user' && input === 'Fail unseen')
        return {
          tool: 'ls',
          args: { path: '.' },
          text: 'Working on Fail unseen',
          thinking: 'Inspect the directory before continuing.',
        };
      return (async function* () {
        yield last?.role === 'tool' ? 'Provider checking result' : 'Working on ' + input;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        if (last?.role === 'tool') throw new Error('Provider failed');
        yield '\nDone';
      })();
    },
  });
  try {
    await page.setViewportSize({ width: 1440, height: 760 });
    await openApp(page, host);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await prompt.fill('Complete unseen');
    await send.click();
    const session = page.getByRole('button', { name: 'Complete unseen', exact: true });
    const indicator = session.locator('..').locator('[role=img]');
    await expect(indicator).toHaveAccessibleName('Running');
    await expect(indicator.locator('[data-state]')).toHaveAttribute('data-state', 'ongoing');
    await expect
      .poll(() =>
        indicator
          .locator('[data-state]')
          .evaluate((node) =>
            node.getAnimations({ subtree: true }).map((animation) => animation.effect?.getTiming().duration),
          ),
      )
      .toEqual([1500, 1500, 1500]);
    await expect(page.locator('[data-message-role=assistant]')).toContainText('Working on Complete unseen');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close settings' })).toBeVisible();
    finish();
    await expect(indicator).toHaveAccessibleName('Completed');
    await expect(indicator.locator('[data-state]')).toHaveAttribute('data-state', 'done');
    await page.getByRole('button', { name: 'Close settings' }).click();
    await expect(indicator).toHaveCount(0);
    await page.reload();
    await expect(session).toBeVisible();
    await expect(indicator).toHaveCount(0);
    await prompt.fill('Fail unseen');
    await send.click();
    const failedTurn = page
      .locator('[data-message-row=assistant]')
      .filter({ hasText: 'Working on Fail unseen' });
    await expect(failedTurn).toBeVisible();
    await expect(page.getByText('Provider checking result', { exact: true })).toBeVisible();
    await expect(failedTurn.getByRole('group')).toHaveCount(0);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    finish();
    await expect(indicator).toHaveAccessibleName('Failed');
    await expect(indicator.locator('[data-state]')).toHaveAttribute('data-state', 'error');
    await session.click();
    await expect(page.locator('[data-run-termination][data-state=failed]')).toBeVisible();
    await expect(failedTurn.getByRole('group')).toBeVisible();
    await expect(failedTurn.locator('[data-execution][data-open=true]')).toHaveCount(0);
    await failedTurn.locator('[data-execution]').first().locator('[data-disclosure-row]').first().click();
    await expect(failedTurn.locator('[data-reasoning] [data-disclosure-preview]')).toHaveText(
      'Inspect the directory before continuing.',
    );
    await expect(indicator).toHaveCount(0);
    await prompt.fill('Stop this');
    await send.click();
    await expect(page.locator('[data-message-role=assistant]').last()).toContainText('Working on Stop this');
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'cancelled');
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(indicator).toHaveCount(0);
  } finally {
    finish();
  }
});
