import { defineConfig } from '@playwright/test';
import { availableParallelism } from 'node:os';

/**
 * Every test boots an isolated application on its own port, so Playwright can overlap them.
 * A worker still holds a Chromium and a host process, and on Windows it also pays PowerShell
 * credential round trips, so the count follows the machine instead of a fixed four: one worker
 * per core beyond the first, capped at four, and half the cores on Windows CI, where four
 * workers on a four-vCPU runner failed. Do not raise a test or assertion timeout to compensate.
 */
const cores = availableParallelism();
const workers = Math.max(
  1,
  Math.min(4, process.env.CI && process.platform === 'win32' ? Math.floor(cores / 2) : cores - 1),
);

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
  workers,
});
