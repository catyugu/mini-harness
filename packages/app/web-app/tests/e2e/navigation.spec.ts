import { expect } from '@playwright/test';
import { browserTest as test, openApp } from './app.ts';

test('conversation navigation searches, renames, switches and deletes visits', async ({ page, launch }) => {
  const { host } = await launch();
  await page.addInitScript(() => {
    localStorage.setItem('mini-harness-collapsed-workspaces', '{');
    localStorage.setItem('mini-harness-parent:deleted', '[false]');
    localStorage.setItem('unrelated-plugin', 'retained');
  });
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

  await page.getByRole('button', { name: 'Renamed chat', exact: true }).click();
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
  await drawer.getByRole('button', { name: 'Select conversations' }).click();
  const all = drawer.getByRole('button', { name: 'Select all', exact: true });
  await all.click();
  await expect(drawer.getByRole('checkbox', { name: 'Select Renamed chat' })).toBeChecked();
  await search.fill('Another');
  await expect(drawer.getByText('0 selected')).toBeVisible();
  await all.click();
  const included = (await drawer
    .getByRole('checkbox', { name: 'Select Another conversation' })
    .getAttribute('id'))!.slice('select-'.length);
  const exported = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/sessions/export');
  await drawer.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await exported).postDataJSON()).toEqual({ ids: [included] });
  await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
  const deletion = page.getByRole('dialog', { name: 'Delete conversations' });
  await expect(deletion).toContainText(
    'Permanently delete the selected conversations and their child conversations?',
  );
  await deletion.getByRole('button', { name: 'Cancel' }).click();
  await expect(drawer.getByText('1 selected')).toBeVisible();
  const target = '**/api/sessions/delete';
  await page.route(target, (route) => route.fulfill({ status: 409, json: { error: 'Busy' } }), { times: 1 });
  await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
  const deleting = page.waitForRequest(target);
  await deletion.getByRole('button', { name: 'Delete', exact: true }).click();
  expect((await deleting).postDataJSON()).toEqual({ ids: [included] });
  await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await search.press('Escape');
  await expect(search).toBeHidden();
  await expect(searchToggle).toBeFocused();
  await drawer.getByRole('button', { name: 'Another conversation', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  const statistics = page.locator('#contextStatus');
  const composerBounds = () =>
    page.locator('#composer').evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return [top, bottom];
    });
  const delayed = /\/api\/sessions\/[^/]+\/(history|context)(?:\?|$)/;
  for (const [width, name, message] of [
    [390, 'Renamed chat', 'Find the violet-sparrow detail'],
    [1280, 'Another conversation', 'Another conversation'],
  ] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
    await expect(statistics).toBeVisible();
    const before = (await composerBounds()).map((value) => expect.closeTo(value, 0));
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
      expect(await composerBounds()).toEqual(before);
    } finally {
      resolve();
    }
    await expect(page.locator('[data-message-role=user]')).toHaveText(message);
    await expect(statistics).toBeVisible();
    expect(await composerBounds()).toEqual(before);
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
    const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    if (name === 'Renamed chat') {
      const geometry = await dialog.evaluate((node) => {
        const rect = (selector: string) => node.querySelector(selector)!.getBoundingClientRect();
        const left = rect('[data-modal-autofocus]'),
          right = rect('[data-danger]');
        const gap = rect('p').top - rect('h2').bottom;
        const bounds = node.getBoundingClientRect();
        const fits = left.left >= bounds.left && right.right <= bounds.right;
        const aligned = Math.abs(left.top - right.top) <= 1 && right.left - left.right >= 4;
        return { compact: gap >= 0 && gap <= 20, aligned, fits };
      });
      expect(geometry).toEqual({ compact: true, aligned: true, fits: true });
    }
    await confirm.click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  expect(titlesAtDeletion).toEqual(['Another conversation', 'New conversation']);
  await page.reload();
  await expect(page.locator('#sessions [data-session-id]')).toHaveCount(0);
  await expect(prompt).toBeEnabled();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('mini-harness-collapsed-workspaces'),
      localStorage.getItem('mini-harness-parent:deleted'),
      localStorage.getItem('unrelated-plugin'),
    ]),
  ).toEqual([null, null, 'retained']);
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
