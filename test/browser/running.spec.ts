import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import { browserTest as test, startIsolatedHost } from '../support/browser.ts';

test('live history remounts and follows the run after navigating away and back', async ({ page, launch }) => {
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { host } = await launch({
    reply: ({ messages }) => {
      if (messages.at(-1)?.content !== 'Keep working') return 'Independent reply';
      return (async function* () {
        yield 'Beginning of the response';
        await held;
        yield '\n\nFinal paragraph';
      })();
    },
    prepare({ home, plugins }) {
      const folder = join(plugins, 'stream-observer');
      mkdirSync(folder);
      writeJson(join(folder, 'plugin.json'), {});
      writeFileSync(
        join(folder, 'web.js'),
        `
export const inject = ['miniRunProjection', 'miniSlots'];
export function apply(ctx) {
  const remove = ctx.effect(() => ctx.miniSlots.register('conversation.history', signal => {
    const node = document.createElement('div');
    node.setAttribute('aria-label', 'Replacement history');
    const render = () => { node.textContent = ctx.miniRunProjection.get().partial; };
    ctx.miniRunProjection.subscribe(['partial', 'history'], render, signal);
    render();
    return node;
  }, { key: 'history', priority: 1 }));
  window.addEventListener('restore-history', remove, { once: true, signal: ctx.fiber.signal });
}
`,
      );
      writeJson(join(home, 'profiles', 'web', 'cordis.patch.yml'), {
        plugins: [{ id: 'stream-observer', name: '../../plugins/stream-observer', client: true }],
      });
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
    await expect(replacement).toHaveText('Beginning of the response');
    await page.reload();
    await expect(replacement).toHaveText('Beginning of the response');
    await page.evaluate(() => window.dispatchEvent(new Event('restore-history')));
    await expect(history.getByText('Beginning of the response', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await prompt.fill('Second conversation');
    await send.click();
    await expect(history.locator('.message.assistant')).toHaveText('Independent reply');
    await page.getByRole('button', { name: 'Keep working', exact: true }).click();
    await expect(history.getByText('Beginning of the response', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
    finish();
    await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'completed');
    await expect(history.locator('.message.assistant')).toHaveCount(1);
    await expect(history.getByText('Final paragraph', { exact: true })).toBeVisible();
  } finally {
    finish();
  }
});

test('the composer can discard queued input, deliver it and stop a response', async ({ page, launch }) => {
  let finish = () => {};
  let waitingFor = '';
  const { host } = await launch({
    reply({ messages }) {
      const input = messages.at(-1)?.content;
      if (input !== 'Wait for the queue' && input !== 'Wait for Stop') return 'Queue delivered';
      waitingFor = input;
      return new Promise<string>((resolve) => {
        finish = () => resolve('First reply');
      });
    },
  });
  try {
    await page.goto(host.url + '/#token=' + host.token);
    const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
    const mode = page.getByRole('button', { name: /^Message sending mode:/ });
    await prompt.fill('Wait for the queue');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => waitingFor).toBe('Wait for the queue');
    await mode.click();
    await page.getByRole('option', { name: 'Queue', exact: true }).click();
    const send = page.getByRole('button', { name: 'Send with Queue', exact: true });
    await prompt.fill('Discard this instruction');
    await send.click();
    const discard = page.getByRole('button', { name: 'Cancel queued message: Discard this instruction' });
    await discard.click();
    await expect(discard).toBeHidden();
    await prompt.fill('Continue');
    await send.click();
    await expect(page.getByText('Queue · Continue', { exact: true })).toBeVisible();
    finish();
    await expect(page.locator('.message.assistant')).toHaveText(['First reply', 'Queue delivered']);
    await expect(mode).toBeHidden();
    await prompt.fill('Wait for Stop');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => waitingFor).toBe('Wait for Stop');
    await page.getByRole('button', { name: 'Stop response' }).click();
    await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'cancelled');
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
  await host.stop();
  const restarted = await startIsolatedHost(paths, Number(new URL(host.url).port));
  try {
    expect(restarted.token).toBe(host.token);
    await composer.fill('After restart');
    await send.click();
    await expect(answers).toHaveText(['Mock response', 'Mock response']);
    await expect(page.locator('#startupStatus')).toBeHidden();
  } finally {
    await page.close();
    await restarted.stop();
  }
});
