import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  timeout: 90000,
  use: {
    browserName: 'chromium',
    headless: true,
    actionTimeout: 12000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.MINI_HARNESS_CHROMIUM,
    },
  },
  reporter: 'list',
  // Each test boots an isolated application, so Playwright can schedule them concurrently.
  workers: 4,
  // A first model answer includes the application boot and stream setup; five seconds is the
  // default and is too tight for a machine running several isolated applications at once.
  expect: { timeout: 15000 },
});
