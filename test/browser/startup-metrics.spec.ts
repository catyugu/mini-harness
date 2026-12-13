import { expect } from '@playwright/test';
import { browserTest as test, openApp } from '../support/browser.ts';

for (const [name, viewport] of [
  ['desktop', { width: 1280, height: 900 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  test('cold Web startup metrics: ' + name, async ({ browser, launch }) => {
    const { host } = await launch();
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => performance.setResourceTimingBufferSize(2000));
      await openApp(page, host);
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForLoadState('networkidle');
      const metrics = await page.evaluate(() => {
        const entries = [
          ...performance.getEntriesByType('navigation'),
          ...performance.getEntriesByType('resource'),
        ].filter((entry): entry is PerformanceResourceTiming => {
          const url = new URL(entry.name);
          return url.origin === location.origin && !url.pathname.startsWith('/api/');
        });
        return {
          requests: entries.length,
          transferBytes: entries.reduce((sum, entry) => sum + entry.transferSize, 0),
          bodyBytes: entries.reduce((sum, entry) => sum + entry.encodedBodySize, 0),
        };
      });
      console.log('STARTUP_METRICS', name, JSON.stringify(metrics));
    } finally {
      await context.close();
    }
  });
}
