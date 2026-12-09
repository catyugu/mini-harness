import { expect } from '@playwright/test';
import {
  browserTest as test,
  expectInViewport,
  readWebProfile,
  settingsSection,
} from '../support/browser.ts';

test('settings apply theme and context defaults and restore them after reload', async ({ page, launch }) => {
  const { host, paths } = await launch();
  const viewport = { width: 320, height: 568 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(host.url + '/#token=' + host.token);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const theme = dialog.getByRole('combobox', { name: 'Theme', exact: true });
  const openSettings = async () => {
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
  };

  await openSettings();
  await expectInViewport(dialog, viewport);
  await settingsSection(page, 'General').click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(theme).toBeEnabled();
  await dialog.getByRole('button', { name: 'All settings' }).click();
  await expect(settingsSection(page, 'General')).toBeFocused();
  await settingsSection(page, 'Context').click();
  const autoCompact = dialog.getByRole('switch', { name: 'Auto compaction' });
  const threshold = dialog.getByRole('spinbutton', { name: 'Trigger threshold (%)' });
  const summary = dialog.getByRole('button', { name: 'Summary model' });
  await expect(threshold).toHaveValue('80');
  await threshold.fill('90');
  await autoCompact.uncheck();
  await summary.click();
  await dialog.getByRole('option', { name: /Mock Model/ }).click();
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  await apply.click();
  await expect(apply).toBeEnabled();
  expect(readWebProfile(paths).configuration('context-management')).toMatchObject({
    autoCompact: false,
    triggerRatio: 0.9,
    summaryModel: { provider: 'local-mock', id: 'mock-model' },
  });

  await page.reload();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await openSettings();
  await settingsSection(page, 'Context').click();
  await expect(autoCompact).not.toBeChecked();
  await expect(threshold).toHaveValue('90');
  await expect(summary).toHaveText('Mock Model');
  await dialog.getByRole('button', { name: 'Restore Default' }).click();
  await expect(autoCompact).toBeChecked();
  await expect(threshold).toHaveValue('80');
  await expect(summary).toHaveText('Current model');

  await threshold.fill('95');
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(dialog).toHaveCount(0);
  await openSettings();
  await settingsSection(page, 'Context').click();
  await expect(threshold).toHaveValue('80');
});

test('primary settings actions preserve their colors on hover in both themes', async ({ page, launch }) => {
  const { host } = await launch();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Context').click();
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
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
});
