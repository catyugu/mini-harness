import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import { browserTest as test } from '../support/browser.ts';

test('capture catalog layout', async ({ page, launch }) => {
  const destination = process.env.CATALOG_CAPTURE_DIR;
  if (!destination) throw new Error('Missing capture directory');
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'layout-preview');
      mkdirSync(folder);
      writeJson(join(folder, 'plugin.json'), {
        title: 'Example local plugin',
        description: 'An example local plugin with configuration and an enable switch.',
      });
      writeFileSync(join(folder, 'web.js'), 'export function apply() {}');
      writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), {
        plugins: [{ id: 'layout-preview', name: '../../plugins/layout-preview', client: true }],
      });
    },
  });
  await page.addInitScript(() => localStorage.setItem('mini-harness-sidebar-width', '280'));
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1920, height: 980 });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  const catalog = page.getByRole('region', { name: 'Plugin catalog' });
  await expect(catalog.getByRole('heading', { name: 'Plugins', exact: true })).toBeInViewport();
  await expect(catalog.getByRole('switch', { name: 'Example local plugin' })).toBeVisible();
  await page.screenshot({ path: join(destination, 'desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(catalog.getByRole('heading', { name: 'Plugins', exact: true })).toBeInViewport();
  await page.screenshot({ path: join(destination, 'mobile.png'), animations: 'disabled' });
});
