import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserTest as test } from '../support/browser.ts';

test('workspace source, preview and diff remain available as the panel changes mode', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare({ cwd }) {
      writeFileSync(join(cwd, 'other.txt'), 'Other file');
      const note = join(cwd, 'notes.md');
      writeFileSync(note, '# Notes\nBefore edits');
      execFileSync('git', ['init', '--quiet'], { cwd });
      execFileSync('git', ['add', 'notes.md', 'other.txt'], { cwd });
      writeFileSync(note, '# Notes\nReadable code');
    },
  });
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Open workspace panel' }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await panel.getByRole('button', { name: 'notes.md', exact: true }).click();
  await panel.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(panel.locator('.file-preview')).toContainText('Readable code');
  await panel.getByRole('button', { name: 'Source', exact: true }).click();
  await panel.getByRole('tab', { name: 'Files', exact: true }).click();
  await panel.getByRole('button', { name: 'other.txt', exact: true }).click();
  await expect(panel.getByText('Other file', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Workspace panel home' }).click();
  await panel.getByRole('button', { name: /Git changes/ }).click();
  await panel.getByRole('button', { name: /^notes.md/ }).click();
  await expect(panel.locator('.diff')).toContainText('+Readable code');
  await panel.getByRole('tab', { name: 'notes.md', exact: true }).click();

  const resize = panel.getByRole('separator');
  await resize.press('ArrowLeft');
  await expect(resize).toHaveAttribute('aria-valuenow', '400');
  await page.setViewportSize({ width: 1190, height: 760 });
  await expect(resize).toHaveAttribute('aria-valuenow', '330');
  await page.setViewportSize({ width: 900, height: 670 });
  const drawer = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(drawer.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 760 });
  await expect(resize).toHaveAttribute('aria-valuenow', '400');
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
  const tabs = panel.getByRole('tab');
  await page.reload();
  await expect(tabs).toHaveText(['Files', 'notes.md', 'other.txt', 'Git changes', 'Diff: notes.md']);
  await expect(panel.getByRole('tab', { name: 'notes.md', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await expect(resize).toHaveAttribute('aria-valuenow', '400');
  await panel.getByRole('button', { name: 'Close workspace panel' }).click();
  await page.reload();
  const open = page.getByRole('button', { name: 'Open workspace panel' });
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  await expect(tabs).toHaveCount(5);
  for (const disabled of [true, false]) {
    const response = await fetch(host.url + '/api/settings', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + host.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: { 'file-preview': { disabled } } }),
    });
    expect(response.ok).toBe(true);
    await expect(panel.getByRole('tab', { name: 'notes.md', exact: true })).toHaveCount(disabled ? 0 : 1);
  }
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
});

test('workspace preview links navigate relative to their source file', async ({ page, launch }) => {
  const { host } = await launch({
    prepare({ cwd }) {
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(
        join(cwd, 'docs', 'guide.md'),
        [
          '# Guide',
          '[Sibling](./detail%20file.txt)',
          '[Parent](../other.txt)',
          '[Alias](../docs/../other.txt#section)',
          '[Anchor](#guide)',
          '[Root](/other.txt)',
          '[Directory](./)',
          '[Directory alias](../docs//.)',
          '[Workspace](/)',
          '[External](https://example.com)',
        ].join('\n'),
      );
      writeFileSync(join(cwd, 'docs', 'detail file.txt'), 'Sibling content');
      writeFileSync(join(cwd, 'other.txt'), 'Parent content');
    },
  });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Open workspace panel' }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await panel.getByRole('button', { name: 'other.txt', exact: true }).click();
  await panel.getByRole('tab', { name: 'Files', exact: true }).click();
  await panel.getByText('docs', { exact: true }).click();
  await panel.getByRole('button', { name: 'guide.md', exact: true }).click();
  const guide = panel.getByRole('tab', { name: 'guide.md', exact: true });
  await expect(panel.getByText('docs/guide.md', { exact: true })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'External' })).toHaveAttribute('href', 'https://example.com');
  await panel.getByRole('link', { name: 'Anchor' }).click();
  await expect(panel.getByText('Document anchors are not supported.', { exact: true })).toBeVisible();
  await panel.getByRole('link', { name: 'Sibling' }).click();
  await expect(panel.getByText('Sibling content', { exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Parent' }).click();
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
  for (const name of ['Alias', 'Root']) {
    await guide.click();
    await panel.getByRole('link', { name, exact: true }).click();
    const parent = panel.getByRole('tab', { name: 'other.txt', exact: true });
    await expect(parent).toHaveCount(1);
    await expect(parent).toHaveAttribute('aria-selected', 'true');
  }
  for (const name of ['Directory', 'Directory alias']) {
    await guide.click();
    await panel.getByRole('link', { name, exact: true }).click();
    await expect(panel.getByRole('button', { name: 'detail file.txt', exact: true })).toBeVisible();
    await expect(panel.getByRole('tab', { name: 'docs', exact: true })).toHaveCount(1);
  }
  await guide.click();
  await panel.getByRole('link', { name: 'Workspace' }).click();
  await expect(panel.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(1);
  const aliases = ['./other.txt', 'docs/../other.txt', 'docs//../other.txt'];
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill(aliases.map((path) => '@' + JSON.stringify(path)).join(' '));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  for (const path of aliases) {
    await page.locator('.message.user').getByRole('button', { name: path, exact: true }).click();
    await expect(panel.getByRole('tab', { name: 'other.txt', exact: true })).toHaveCount(1);
    await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
  }
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'other.txt', exact: true })).toHaveCount(1);
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
});

test('an open file preview and diff refresh after an agent write', async ({ page, launch }) => {
  const { host, paths } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.role === 'tool'
        ? 'Done'
        : { tool: 'write', args: { path: 'update.js', content: 'const updated = 2;\n' } },
    prepare({ cwd }) {
      writeFileSync(join(cwd, 'update.js'), 'const updated = 1;\n');
      execFileSync('git', ['init', '--quiet'], { cwd });
      execFileSync('git', ['add', 'update.js'], { cwd });
    },
  });
  const file = join(paths.cwd, 'update.js');
  let finishSettings = () => {};
  const settingsReady = new Promise<void>((resolve) => {
    finishSettings = resolve;
  });
  await page.route('**/api/settings', async (route) => {
    await settingsReady;
    await route.continue();
  });
  try {
    await page.goto(host.url + '/#token=' + host.token);
    await page.getByRole('button', { name: 'Open workspace panel', exact: true }).click();
  } finally {
    finishSettings();
  }
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Git changes/ }).click();
  await panel.getByRole('button', { name: /^update.js/ }).click();
  await expect(panel.locator('.diff:visible')).toContainText('const updated = 1;');
  await panel.getByRole('button', { name: 'Workspace panel home' }).click();
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await expect(panel.locator('.file-preview')).toContainText('const updated = 1;');
  await expect(panel.locator('.file-preview')).toHaveAttribute('aria-hidden', 'true');
  await expect(panel.locator('.file-accessible-source')).toHaveText('const updated = 1;');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Update the file @"update.js"');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(panel.locator('.file-preview')).toContainText('const updated = 2;');
  await panel.getByRole('tab', { name: 'Diff: update.js', exact: true }).click();
  await expect(panel.locator('.diff .added')).toContainText(['+const updated = 1;', '+const updated = 2;']);
  const preview = panel.getByRole('tab', { name: 'update.js', exact: true });
  await preview.click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  writeFileSync(file, 'const updated = 3;\n');
  await page.locator('.message.user').getByRole('button', { name: 'update.js', exact: true }).click();
  await expect(preview).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.file-preview:visible')).toContainText('const updated = 3;');
});
