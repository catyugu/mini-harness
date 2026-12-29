import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './dist/packages',
  testMatch: '**/tests/**/*.spec.js',
  timeout: 90000,
  // windows-latest has four vCPUs and runs four isolated hosts plus four browser workers; a cold
  // reload or a first-time plugin asset compile can exceed the five-second default assertion window.
  // This is a capacity budget, not a weaker assertion.
  expect: { timeout: 10000 },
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
});
