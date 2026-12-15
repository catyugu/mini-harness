import { expect } from '@playwright/test';
import { browserTest as test, openApp } from '../support/browser.ts';

test('conversation navigation searches, renames, switches and deletes visits', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const assistant = page.locator('[data-message-role=assistant]');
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
  const results = drawer.locator('button[id^=session-]');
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
  const statistics = page.locator('#contextStatus');
  const composerBounds = () =>
    page.locator('#composer').evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return { top, bottom };
    });
  const delayed = /\/api\/sessions\/[^/]+\/(history|context)(?:\?|$)/;
  for (const [width, name, message] of [
    [390, 'Renamed chat', 'Find the violet-sparrow detail'],
    [1280, 'Another conversation', 'Another conversation'],
  ] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
    await expect(statistics).toBeVisible();
    const before = await composerBounds();
    const { promise, resolve } = Promise.withResolvers<void>();
    await page.route(delayed, async (route) => {
      await promise;
      await route.continue();
    });
    try {
      await (width === 390 ? drawer : page).getByRole('button', { name, exact: true }).click();
      if (width === 390) await expect(drawer).toBeHidden();
      await expect(statistics).toHaveCount(1);
      await expect(statistics).toBeHidden();
      const loading = await composerBounds();
      expect(loading.top).toBeCloseTo(before.top, 0);
      expect(loading.bottom).toBeCloseTo(before.bottom, 0);
    } finally {
      resolve();
    }
    await expect(page.locator('[data-message-role=user]')).toHaveText(message);
    await expect(statistics).toBeVisible();
    const settled = await composerBounds();
    expect(settled.top).toBeCloseTo(before.top, 0);
    expect(settled.bottom).toBeCloseTo(before.bottom, 0);
    await page.unroute(delayed);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const title = page.locator('#viewTitle');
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
  for (const name of ['Renamed chat', 'Another conversation']) {
    await page.getByRole('button', { name, exact: true }).hover();
    await page.getByRole('button', { name: 'Delete ' + name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete conversation' });
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
    const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });
    await expect(cancel).toBeFocused();
    const heading = (await dialog.getByRole('heading', { name: 'Delete conversation' }).boundingBox())!;
    const message = (await dialog.getByText(/^Permanently delete/).boundingBox())!;
    const left = (await cancel.boundingBox())!;
    const right = (await confirm.boundingBox())!;
    const bounds = (await dialog.boundingBox())!;
    expect(message.y - heading.y - heading.height).toBeLessThanOrEqual(20);
    expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
    expect(right.x - left.x - left.width).toBeGreaterThanOrEqual(4);
    expect(bounds.x + bounds.width - right.x - right.width).toBeCloseTo(16, 0);
    await confirm.click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  expect(titlesAtDeletion).toEqual(['Another conversation', 'New conversation']);
  expect(missingResources).toEqual([]);
  await expect(prompt).toBeEnabled();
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
