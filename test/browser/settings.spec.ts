import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installClientFixture } from '../support/plugin-fixture.ts';
import {
  browserTest as test,
  addWebProfileEntries,
  expectInViewport,
  readWebProfile,
  settingsSection,
  openApp,
} from '../support/browser.ts';

test('settings apply theme and context defaults and restore them after reload', async ({ page, launch }) => {
  const { host, paths } = await launch();
  const viewport = { width: 320, height: 568 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await openApp(page, host);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const theme = dialog.getByRole('combobox', { name: 'Theme', exact: true });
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
  await theme.click();
  await page.getByRole('option', { name: 'Light', exact: true }).click();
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
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(summary).toBeFocused();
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
  await dialog.getByRole('button', { name: 'Restore inherited' }).click();
  await expect(autoCompact).toBeChecked();
  await expect(threshold).toHaveValue('80');
  await expect(summary).toHaveText('Current model');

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
  await expect(dialog.getByRole('alert')).toContainText('This item changed');
  await expect(threshold).toHaveValue('95');
  expect(readWebProfile(paths).configuration('context-management').triggerRatio).toBe(0.85);
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await expect(dialog).toHaveCount(0);
  await openSettings();
  await settingsSection(page, 'Context').click();
  await expect(threshold).toHaveValue('85');
});

test('primary settings actions preserve their colors on hover in both themes', async ({ page, launch }) => {
  const { host } = await launch();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).click();
  await page.getByRole('option', { name: '中文', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  const languageLabel = page.getByText('语言', { exact: true }).filter({ visible: true });
  const computed = await languageLabel.evaluate((node) => {
    node.setAttribute('data-font-sample', 'language');
    const style = getComputedStyle(node);
    return {
      fontFamily: style.fontFamily,
      fontWeight: style.fontWeight,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
    };
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '[data-font-sample="language"]',
  });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fonts.some((font) => font.glyphCount > 0)).toBe(true);
  console.log(
    'ui-font-evidence',
    JSON.stringify({ platform: process.platform, lang: 'zh-CN', computed, fonts }),
  );
  await cdp.detach();
  await languageLabel.evaluate((node) => node.removeAttribute('data-font-sample'));
  expect(computed.fontWeight).toBe('400');
  expect(computed.fontSize).toBe('13px');
  await page.getByRole('combobox', { name: '语言', exact: true }).click();
  await page.getByRole('option', { name: 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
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

test('settings notice floats above the wide launcher and hides in the rail', async ({ page, launch }) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'settings-notice');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `import { jsx } from 'react/jsx-runtime';
         export const inject = ['miniSlots'];
         export function apply(ctx) {
           ctx.miniSlots.register('settings.notice', ({ openSettings }) =>
             jsx('button', { 'data-settings-notice': '', onClick: () => openSettings(),
               children: 'A full width settings notice' }), {});
         }`,
      );
      installClientFixture(paths, 'settings-notice');
      addWebProfileEntries(paths, [{ insert: [{ id: 'settings-notice', name: 'settings-notice' }] }]);
    },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  const notice = page.locator('[data-settings-notice]');
  const row = page.locator('.settings-notice-row');
  await expect(notice).toBeVisible();
  await expect(row).toHaveCSS('height', '0px');
  const geometry = await row.evaluate((node) => {
    const row = node.getBoundingClientRect();
    const content = node.firstElementChild!.getBoundingClientRect();
    return { width: row.width, contentWidth: content.width, top: row.top, bottom: content.bottom };
  });
  expect(geometry.contentWidth).toBe(geometry.width);
  expect(geometry.bottom).toBe(geometry.top);
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(notice).toBeHidden();
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(notice).toBeVisible();
  await notice.click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});
