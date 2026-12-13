import { expect } from '@playwright/test';
import { join } from 'node:path';
import { browserTest as test, openApp } from '../support/browser.ts';

const directory = process.env.PI_EVIDENCE_DIR;
test.skip(!directory, 'Temporary before/after evidence capture');

for (const viewport of [
  { width: 1366, height: 900, label: 'desktop' },
  { width: 420, height: 780, label: 'mobile' },
]) {
  for (const section of ['Built-in plugins', 'Model']) {
    test(`Pi evidence: ${viewport.label} ${section}`, async ({ page, launch }) => {
      const { host } = await launch();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.emulateMedia({ colorScheme: 'light' });
      await openApp(page, host);
      if (viewport.label === 'mobile') await page.getByRole('button', { name: 'Toggle navigation' }).click();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await settings.getByRole('button', { name: section, exact: true }).click();
      if (section === 'Built-in plugins') {
        const pi = settings.locator('[data-plugin-toggle="pi"], [data-plugin-toggle="pi-adapter"]');
        await expect(pi).toBeVisible();
        await pi.scrollIntoViewIfNeeded();
      } else {
        await settings.getByRole('button', { name: 'Add provider' }).click();
        await settings
          .getByRole('combobox', { name: 'Provider', exact: true })
          .selectOption({ label: 'OpenAI' });
      }
      await page.screenshot({
        path: join(directory!, viewport.label + '-' + section.toLowerCase().replace(' ', '-') + '.png'),
        animations: 'disabled',
      });
    });
  }
}
