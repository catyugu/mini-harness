import { expect } from '@playwright/test';
import { browserTest as test, openApp } from '../support/browser.ts';

for (const [name, viewport] of [
  ['desktop', { width: 1280, height: 900 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  test('cold Web startup metrics: ' + name, async ({ page, launch }) => {
    const { host } = await launch();
    await page.setViewportSize(viewport);
    await page.addInitScript(() => performance.setResourceTimingBufferSize(2000));
    await openApp(page, host);
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
    const metrics = await page.evaluate(async () => {
      await document.fonts.ready;
      const resources = () =>
        [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].filter(
          (entry): entry is PerformanceResourceTiming => {
            const url = new URL(entry.name);
            return url.origin === location.origin && !url.pathname.startsWith('/api/');
          },
        );
      // The API change stream remains connected; measure a stable public-resource set, not networkidle.
      let entries = resources();
      let stable = 0;
      for (let attempt = 0; attempt < 100 && stable < 5; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const next = resources();
        stable = next.length === entries.length ? stable + 1 : 0;
        entries = next;
      }
      if (stable < 5) throw new Error('Public resources did not settle');
      return {
        requests: entries.length,
        transferBytes: entries.reduce((sum, entry) => sum + entry.transferSize, 0),
        bodyBytes: entries.reduce((sum, entry) => sum + entry.encodedBodySize, 0),
      };
    });
    console.log('STARTUP_METRICS', name, JSON.stringify(metrics));
  });
}
