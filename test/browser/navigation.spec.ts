import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { installClientFixture } from '../support/plugin-fixture.ts';

test('mobile navigation searches, renames and switches conversations', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const assistant = page.locator('.message.assistant');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await prompt.fill('Find the violet-sparrow detail');
  await send.click();
  await expect(assistant).toHaveText('Mock response');
  await page.getByRole('button', { name: 'Find the violet-sparrow detail', exact: true }).hover();
  await page.getByRole('button', { name: 'Rename Find the violet-sparrow detail' }).click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Renamed chat');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Renamed chat', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await prompt.fill('Another conversation');
  await send.click();
  await expect(assistant).toHaveText('Mock response');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Conversations' });
  const searchToggle = drawer.getByRole('button', { name: 'Search workspaces and conversations' });
  const search = drawer.getByRole('searchbox', { name: 'Search workspaces and conversations' });
  const results = drawer.locator('.session-name');
  await searchToggle.click();
  await expect(search).toBeFocused();
  await search.fill('violet-sparrow');
  await expect(results).toHaveText(['Renamed chat']);
  await search.press('Escape');
  await expect(search).toBeHidden();
  await expect(searchToggle).toBeFocused();
  await drawer.getByRole('button', { name: 'Select conversations' }).click();
  await drawer.getByRole('checkbox', { name: 'Select Renamed chat', exact: true }).check();
  await expect(drawer.getByText('1 selected')).toBeVisible();
  await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
  const statistics = page.locator('.context-status');
  const composerBottom = () =>
    page.locator('#composer').evaluate((node) => node.getBoundingClientRect().bottom);
  await expect(statistics).toBeVisible();
  const bottom = await composerBottom();
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route('**/api/sessions/*/context', async (route) => {
    await promise;
    await route.continue();
  });
  try {
    await drawer.getByRole('button', { name: 'Renamed chat', exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(statistics).toBeHidden();
    expect(await composerBottom()).toBeCloseTo(bottom, 0);
  } finally {
    resolve();
  }
  await expect(page.locator('.message.user')).toHaveText('Find the violet-sparrow detail');
  await expect(statistics).toBeVisible();
  expect(await composerBottom()).toBeCloseTo(bottom, 0);
});

test('desktop navigation remembers its width and the workspace panel adapts around it', async ({
  page,
  launch,
}) => {
  const { host } = await launch();
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  const sidebar = page.locator('#sidebar');
  const handle = page.locator('#sidebarResize');
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  await expect(sidebar).toHaveCSS('width', '340px');
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error('Missing navigation separator');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 150, bounds.y + bounds.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(sidebar).toHaveCSS('width', '280px');
  await handle.press('ArrowRight');
  await expect(sidebar).toHaveCSS('width', '300px');
  await toggle.click();
  await expect(handle).toBeHidden();
  await toggle.click();
  await page.reload();
  await expect(sidebar).toHaveCSS('width', '300px');

  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  const panelHandle = panel.getByRole('separator', { name: 'Resize workspace panel' });
  const open = page.getByRole('button', { name: 'Open workspace panel' });
  await open.click();
  await panelHandle.press('ArrowLeft');
  await expect(panelHandle).toHaveAttribute('aria-valuenow', '400');
  await page.setViewportSize({ width: 1140, height: 900 });
  await expect(panelHandle).toHaveAttribute('aria-valuenow', '320');
  await expect(sidebar).toHaveCSS('width', '300px');
  await page.setViewportSize({ width: 900, height: 900 });
  const drawer = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(drawer.getByRole('button', { name: 'Close workspace panel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panelHandle).toHaveAttribute('aria-valuenow', '400');
  await expect(sidebar).toHaveCSS('width', '300px');

  await page.getByRole('button', { name: 'Add workspace', exact: true }).click();
  const path = page.getByRole('textbox', { name: 'Absolute directory path', exact: true });
  await path.fill('/keep-this-workspace-draft');
  await path.evaluate((node) => {
    node.dataset.draftIdentity = 'retained';
  });
  const headers = { Authorization: 'Bearer ' + host.token };
  const configurationUrl = host.url + '/api/settings/plugins/locale';
  const configuration = await (await page.request.get(configurationUrl + '?target=home', { headers })).json();
  const update = await page.request.put(configurationUrl, {
    headers,
    data: { target: 'home', version: configuration.version, config: { preference: 'zh' } },
  });
  expect(update.ok()).toBe(true);
  const translatedPath = page.getByRole('textbox', { name: '目录的绝对路径', exact: true });
  await expect(translatedPath).toHaveValue('/keep-this-workspace-draft');
  await expect(translatedPath).toHaveAttribute('data-draft-identity', 'retained');
  await page.keyboard.press('Escape');
});

test('deleting a conversation ends only the affected visit before the request', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  const title = page.locator('#viewTitle');
  const prompt = page.getByRole('textbox', { name: 'Message' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  for (const name of ['Earlier conversation', 'Current conversation']) {
    await prompt.fill(name);
    await send.click();
    await expect(page.getByText('Mock response', { exact: true })).toBeVisible();
    await expect(title).toHaveText(name);
    if (name === 'Earlier conversation')
      await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  }

  const missingResources: string[] = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (response.status() === 404 && /\/(context|skills)$/.test(pathname)) missingResources.push(pathname);
  });
  const titlesAtDeletion: (string | null)[] = [];
  await page.route('**/api/sessions/delete', async (route) => {
    titlesAtDeletion.push(await title.textContent());
    await route.continue();
  });
  for (const name of ['Earlier conversation', 'Current conversation']) {
    await page.getByRole('button', { name, exact: true }).hover();
    await page.getByRole('button', { name: 'Delete ' + name, exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Delete conversation' })
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  expect(titlesAtDeletion).toEqual(['Current conversation', 'New conversation']);
  expect(missingResources).toEqual([]);
  await expect(prompt).toBeEnabled();
});

test('leaving a page remounts the conversation and resets page-local state', async ({ page, launch }) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'probe-page');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
        import { useState } from 'react';
        import { jsx } from 'react/jsx-runtime';
        export const inject = ['miniPages', 'miniSlots', 'locale'];
        export function apply(ctx) {
          ctx.miniPages.contribute('probe:page', {
            title: { en: 'Probe page', zh: 'Probe page' },
            View: function ProbePage() {
              const [count, setCount] = useState(0);
              return jsx('button', {
                className: 'probe-counter',
                onClick: () => setCount(count + 1),
                children: 'probe:' + count,
              });
            },
          });
        }
        `,
      );
      installClientFixture(paths, 'probe-page');
      addWebProfileEntries(paths, [{ insert: [{ id: 'probe-page', name: 'probe-page' }] }]);
    },
  });
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const conversation = page.locator('.conversation');
  const openPage = page.getByRole('button', { name: 'Probe page', exact: true });
  const pageCounter = page.locator('.probe-counter');
  await prompt.fill('First conversation');
  await send.click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');
  await prompt.fill('Draft for the first conversation');
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await prompt.fill('Second conversation');
  await send.click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');

  await openPage.click();
  await expect(page.locator('.plugin-page h1')).toHaveText('Probe page');
  await expect(conversation).toHaveCount(0);
  await pageCounter.click();
  await expect(pageCounter).toHaveText('probe:1');

  await page
    .getByRole('navigation', { name: 'Conversation tree' })
    .getByRole('button', { name: 'First conversation', exact: true })
    .click();
  await expect(conversation).toBeVisible();
  await expect(pageCounter).toHaveCount(0);
  await expect(prompt).toHaveText('Draft for the first conversation');

  await openPage.click();
  await expect(pageCounter).toHaveText('probe:0');
  await expect(conversation).toHaveCount(0);
});
