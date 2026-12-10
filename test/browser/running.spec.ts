import { installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import {
  addWebProfileEntries,
  browserTest as test,
  settingsSection,
  startIsolatedHost,
} from '../support/browser.ts';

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
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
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
      writeFileSync(join(paths.cwd, 'stream.txt'), 'Preview during generation');
      const folder = join(paths.plugins, 'stream-observer');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import { jsx } from 'react/jsx-runtime';
export const inject = ['miniSessions', 'miniSelection', 'miniSlots', 'locale'];
export function apply(ctx) {
  let session;
  let retained;
  const retention = new AbortController();
  window.addEventListener('release-retained-session', () => retention.abort(), { once: true, signal: ctx.fiber.signal });
  let unsubscribe;
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  function select() {
    unsubscribe?.();
    const id = ctx.miniSelection.activeConversation;
    session = id ? ctx.miniSessions.acquire(id, AbortSignal.any([ctx.fiber.signal, ctx.miniSelection.signal])) : undefined;
    if (session && !retained) {
      retained = ctx.miniSessions.acquire(id, AbortSignal.any([ctx.fiber.signal, retention.signal]));
      document.body.dataset.sharedSession = String(retained === session);
      document.body.dataset.retainedSession = 'active';
      retained.signal.addEventListener('abort', () => { document.body.dataset.retainedSession = 'released'; }, { once: true });
    }
    unsubscribe = session?.subscribe(notify);
    notify();
  }
  ctx.on('selection/changed', select);
  ctx.effect(() => () => { unsubscribe?.(); listeners.clear(); });
  select();
  const current = { getSnapshot: () => session?.getSnapshot(), subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
  const remove = ctx.miniSlots.register('conversation.history', ctx.miniSlots.bind(() => ({ hooks: { session: current } }), function History({ useSession }) {
    return jsx('div', { 'aria-label': 'Replacement history', children: useSession(value => value?.partial) });
  }, 'common'), { key: 'history', priority: 1 });
  window.addEventListener('restore-history', remove, { once: true, signal: ctx.fiber.signal });
  window.addEventListener('replace-composer', () => {
    const restore = ctx.miniSlots.register('conversation.composer-view', function Composer() {
      return jsx('div', { children: 'Replacement composer' });
    }, { key: 'composer', priority: 1 });
    window.addEventListener('restore-composer', restore, { once: true, signal: ctx.fiber.signal });
  }, { signal: ctx.fiber.signal });
}
`,
      );
      installClientFixture(paths, 'stream-observer');
      addWebProfileEntries(paths, [{ insert: [{ id: 'stream-observer', name: 'stream-observer' }] }]);
    },
  });
  try {
    await page.goto(host.url + '/#token=' + host.token);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const history = page.getByRole('region', { name: 'Messages' });
    await prompt.fill('Keep working');
    await send.click();
    const replacement = page.getByLabel('Replacement history');
    await expect(replacement).toHaveText(opening);
    let connections = 0;
    await page.route(/\/api\/sessions\/[^/]+\/events\?/, (route) =>
      ++connections === 1 ? route.abort('connectionreset') : route.continue(),
    );
    await page.reload();
    await expect(replacement).toHaveText(opening);
    await expect.poll(() => connections).toBeGreaterThan(1);
    await page.evaluate(() => window.dispatchEvent(new Event('restore-history')));
    const heading = history.getByRole('heading', { name: 'Beginning of the response' });
    const answers = history.locator('.message.assistant');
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
    await expect(reference).toHaveCount(0);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await answers.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(answers.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    expect(await page.evaluate(async () => (await navigator.clipboard.readText()).trimEnd())).toBe(code);
    await expect(answers.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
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
    await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
    await prompt.fill('Draft during streaming');
    await page.evaluate(() => window.dispatchEvent(new Event('replace-composer')));
    await expect(page.getByText('Replacement composer')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('restore-composer')));
    await expect(prompt).toHaveText('Draft during streaming');
    await prompt.fill('');
    finish();
    await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'completed');
    await expect(answers).toHaveCount(1);
    await expect(history.getByText('Final paragraph', { exact: true })).toBeVisible();
    await expect(formula).toHaveCount(1);
    await expect(reference).toHaveAttribute('href', 'https://example.test/details');

    const finalHtml = await answers.innerHTML();
    await prompt.fill('Repeat Markdown');
    await send.click();
    await expect(formula).toHaveCount(2);
    expect(await answers.last().innerHTML()).toBe(finalHtml);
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
    await page.goto(host.url + '/#token=' + host.token);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const setMode = async (value: 'queue' | 'interrupt') => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await settingsSection(page, 'General').click();
      const mode = page.getByRole('combobox', { name: 'Message sending mode' });
      await mode.selectOption(value);
      await expect(mode).toBeEnabled();
      await page.getByRole('button', { name: 'Close settings' }).click();
    };
    const stop = page.getByRole('button', { name: 'Stop response' });
    const answers = page.locator('.message.assistant');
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
    await discard.click();
    await expect(discard).toBeHidden();
    await prompt.fill('Continue');
    await send.click();
    await expect(page.getByText('Queue · Continue', { exact: true })).toBeVisible();
    finish();
    await expect(answers).toHaveText(['First reply', 'Queue delivered']);
    await expect(page.getByRole('button', { name: /^Message sending mode:/ })).toHaveCount(0);
    await prompt.fill('Wait for Stop');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const stopped = page.getByRole('heading', { name: 'Stoppable response' });
    await expect(stopped).toBeVisible();
    await expect(answers.locator('.katex')).toHaveCount(0);
    await page.getByRole('button', { name: 'Stop response' }).click();
    await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'cancelled');
    await expect(answers.locator('.katex')).toHaveCount(1);
    await expect(stopped).toHaveCount(1);
    finish();
    await prompt.fill('Wait to interrupt');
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
    await expect(stopped).toHaveCount(1);
  } finally {
    finish();
  }
});

test('an open tab recovers credentials and reconnects to the same instance after restart', async ({
  page,
  launch,
}) => {
  const { host, paths } = await launch();
  await page.goto(host.url + '/#token=' + host.token);
  const composer = page.getByRole('textbox', { name: 'Message' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const answers = page.locator('.message.assistant');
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
  const profile = parse(readFileSync(file, 'utf8')) as ProfileEntry[];
  writeJson(
    file,
    profile.map((entry) => (entry.id === 'theme' ? { ...entry, config: { appearance: 'dark' } } : entry)),
  );
  const restarted = await startIsolatedHost(paths, Number(new URL(host.url).port));
  try {
    expect(restarted.token).toBe(host.token);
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
