import { expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  browserTest as test,
  expectInViewport,
  readWebProfile,
  settingsSection,
  openApp,
  patchSettings,
} from '../support/browser.ts';

test('settings and plugin configuration have distinct entries and persist changes', async ({
  page,
  launch,
}) => {
  const { host, paths } = await launch({
    prepare(paths) {
      const manifest = join(paths.home, 'profiles', 'web', 'package.json');
      const value = JSON.parse(readFileSync(manifest, 'utf8'));
      value.miniHarness.profile.toggles.push('context-management');
      writeFileSync(manifest, JSON.stringify(value));
    },
  });
  const viewport = { width: 320, height: 568 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openApp(page, host);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const theme = dialog.getByRole('group', { name: 'Theme', exact: true });
  const openSettings = async () => {
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
  };

  await openSettings();
  await expectInViewport(dialog, viewport);
  const close = dialog.getByRole('button', { name: 'Close settings' });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(close).not.toBeFocused();
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await settingsSection(page, 'General').click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expectInViewport(theme, viewport);
  await expect(theme.getByRole('button', { name: 'System', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const light = theme.getByRole('button', { name: 'Light', exact: true });
  await expect(light).toHaveAttribute('aria-pressed', 'false');
  await light.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(light).toBeEnabled();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'All settings' }).click();
  await expect(settingsSection(page, 'General')).toBeFocused();
  await expect(settingsSection(page, 'Context')).toHaveCount(0);
  await expect(settingsSection(page, 'Model')).toBeVisible();
  await settingsSection(page, 'Built-in plugins').click();
  await expect(dialog.getByRole('heading', { name: 'Other built-in plugins' })).toBeVisible();
  for (const id of ['agent', 'model-runtime', 'run-execution']) {
    await expect(dialog.locator('[data-plugin-inventory="' + id + '"]')).toHaveCount(1);
    await expect(dialog.locator('[data-plugin-toggle="' + id + '"]')).toHaveCount(0);
  }
  await expect(dialog.locator('[data-plugin-inventory="context-management"]')).toHaveCount(1);
  await expect(dialog.locator('[data-plugin-toggle="context-management"]')).toBeChecked();
  await expect(dialog.locator('[data-plugin-inventory="auto-continue"]')).toHaveCount(1);
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const agentInventory = dialog.locator('[data-plugin-inventory="agent"]');
  await agentInventory.scrollIntoViewIfNeeded();
  await expectInViewport(agentInventory, viewport);
  const continuation = dialog.locator('[data-plugin-toggle="auto-continue"]');
  await expect(continuation).toBeChecked();
  await continuation.click();
  await expect(continuation).not.toBeChecked();
  await continuation.click();
  await expect(continuation).toBeChecked();
  await expect(continuation).toBeEnabled();
  await page.screenshot({ path: 'test-results/built-in-plugins-after.png' });
  await close.click();
  const catalog = page.locator('#pluginCatalog');
  const context = catalog.locator('button[data-plugin-row="context-management"]');
  const allPlugins = catalog.getByRole('button', { name: 'All plugins', exact: true });
  const openContext = async () => {
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('button', { name: 'Browse plugins', exact: true }).click();
    await expect(context).toBeVisible();
    for (const id of ['settings', 'model-admin', 'plugins', 'agent', 'model-runtime', 'run-execution'])
      await expect(catalog.locator('button[data-plugin-row="' + id + '"]')).toHaveCount(0);
    await expect(catalog.locator('[data-plugin-toggle="context-management"]')).toHaveCount(0);
    expect(await catalog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/plugin-catalog-after.png' });
    await context.click();
  };
  await openContext();
  const autoCompact = catalog.getByRole('switch', { name: 'Auto compaction' });
  const threshold = catalog.getByRole('spinbutton', { name: 'Trigger threshold (%)' });
  const summary = catalog.getByRole('combobox', { name: 'Summary model', exact: true });
  await expect(threshold).toHaveValue('80');
  await threshold.fill('95');
  await allPlugins.click();
  await expect(threshold).toHaveCount(0);
  await context.click();
  await expect(threshold).toHaveValue('80');
  await threshold.fill('90');
  await expect(autoCompact).toBeChecked();
  await autoCompact.click();
  await expect(autoCompact).not.toBeChecked();
  await expect(summary).toHaveValue('null');
  await summary.selectOption(JSON.stringify({ provider: 'local-mock', id: 'mock-model' }));
  await expect(summary).toHaveValue(JSON.stringify({ provider: 'local-mock', id: 'mock-model' }));
  const apply = catalog.getByRole('button', { name: 'Apply', exact: true });
  await apply.click();
  await expect(catalog.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await expect(apply).toBeDisabled();
  expect(readWebProfile(paths).configuration('context-management')).toMatchObject({
    autoCompact: false,
    triggerRatio: 0.9,
    summaryModel: { provider: 'local-mock', id: 'mock-model' },
  });

  await page.reload();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await openContext();
  await expect(autoCompact).not.toBeChecked();
  await expect(threshold).toHaveValue('90');
  await expect(summary).toHaveValue(JSON.stringify({ provider: 'local-mock', id: 'mock-model' }));
  await catalog.getByRole('button', { name: 'Restore inherited' }).click();
  await expect(autoCompact).toBeChecked();
  await expect(threshold).toHaveValue('80');
  await expect(summary).toHaveValue('null');

  await threshold.fill('95');
  await threshold.evaluate((node) => {
    node.dataset.draftIdentity = 'retained';
  });
  const headers = { Authorization: 'Bearer ' + host.token };
  const configurationUrl = host.url + '/api/settings/plugins/context-management';
  const baseline = await (await page.request.get(configurationUrl + '?target=profile', { headers })).json();
  const synchronized = page.waitForResponse(
    async (response) =>
      response.url().startsWith(configurationUrl + '?') &&
      response.request().method() === 'GET' &&
      response.status() === 200 &&
      (await response.json()).config.triggerRatio === 0.85,
  );
  const update = await page.request.put(configurationUrl, {
    headers,
    data: {
      target: 'profile',
      version: baseline.version,
      config: { ...baseline.config, triggerRatio: 0.85 },
    },
  });
  expect(update.ok()).toBe(true);
  await synchronized;
  await expect(threshold).toHaveValue('95');
  await expect(threshold).toHaveAttribute('data-draft-identity', 'retained');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(catalog.getByRole('status').filter({ hasText: 'This item changed' })).toBeVisible();
  await expect(threshold).toHaveValue('95');
  expect(readWebProfile(paths).configuration('context-management').triggerRatio).toBe(0.85);
  await allPlugins.click();
  await expect(threshold).toHaveCount(0);
  await context.click();
  await expect(threshold).toHaveValue('85');
  await page.setViewportSize({ width: 1280, height: 720 });
  await allPlugins.click();
  await page.screenshot({ path: 'test-results/plugin-catalog-desktop-after.png' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Built-in plugins').click();
  await expect(dialog.locator('[data-plugin-inventory="agent"]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/built-in-plugins-desktop-after.png' });
  await close.click();
  await context.click();
  await threshold.fill('95');
  await expect(apply).toBeEnabled();
  for (const colorScheme of ['light', 'dark'] as const) {
    const changed = await page.request.patch(host.url + '/api/settings', {
      headers,
      data: { patches: [{ id: 'theme', config: { appearance: colorScheme } }] },
    });
    expect(changed.ok()).toBe(true);
    await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
    await page.mouse.move(0, 0);
    const { backgroundColor, color } = await apply.evaluate((node) => {
      const style = getComputedStyle(node);
      return { backgroundColor: style.backgroundColor, color: style.color };
    });
    await apply.hover();
    await expect(apply).toHaveCSS('background-color', backgroundColor);
    await expect(apply).toHaveCSS('color', color);
  }

  await patchSettings(host, [{ id: 'context-management', disabled: true }]);
  await expect(threshold).toHaveCount(0);
  await expect(context).toHaveCount(0);
  await expect(catalog).toBeFocused();
  await patchSettings(host, [{ id: 'context-management', disabled: false }]);
  await expect(context).toBeVisible();
  await expect(threshold).toHaveCount(0);
  await context.click();
  await expect(threshold).toHaveValue('85');
});
