import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserTest as test } from '../support/browser.ts';

test('workspace previews follow relative links and restore canonical tabs', async ({ page, launch }) => {
  const { host } = await launch({
    prepare({ cwd }) {
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(
        join(cwd, 'docs', 'guide.md'),
        [
          '# Guide',
          '',
          '- [x] Completed task',
          '- [ ] Open task',
          '',
          'Inline math: $x^2$.',
          '',
          '$$',
          'x^2 + y^2 = z^2',
          '$$',
          '',
          '[Sibling](./detail%20file.txt)',
          '[Parent](../other.txt)',
          '[Alias](../docs/../other.txt#section)',
          '[Directory](./)',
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
  await panel.getByText('docs', { exact: true }).click();
  await panel.getByRole('button', { name: 'guide.md', exact: true }).click();
  const guide = panel.getByRole('tab', { name: 'guide.md', exact: true });
  const preview = panel.getByRole('tabpanel', { name: 'guide.md' });
  await expect(preview.locator('input:checked')).toHaveCount(1);
  await expect(preview.getByRole('checkbox')).toHaveCount(2);
  await expect(preview.getByRole('checkbox', { checked: false })).toBeDisabled();
  await expect(preview.locator('.katex')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(panel.locator('.file-preview')).toContainText('[Sibling](./detail%20file.txt)');
  await panel.getByRole('button', { name: 'Source', exact: true }).click();
  await panel.getByRole('link', { name: 'Sibling' }).click();
  await expect(panel.getByText('Sibling content', { exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Directory', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'detail file.txt', exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Parent' }).click();
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
  await guide.click();
  await panel.getByRole('link', { name: 'Alias' }).click();
  const parent = panel.getByRole('tab', { name: 'other.txt', exact: true });
  await expect(parent).toHaveCount(1);
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(parent).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('Parent content', { exact: true })).toBeVisible();
});

test('workspace preview and diff refresh after an agent write', async ({ page, launch }) => {
  const { host } = await launch({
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
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Open workspace panel', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await panel.getByRole('button', { name: /Git changes/ }).click();
  await panel.getByRole('button', { name: /^update\.js/ }).click();
  await expect(panel.locator('.diff .added')).toHaveText(['+const updated = 1;']);
  await panel.getByRole('button', { name: 'Workspace panel home' }).click();
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await expect(panel.locator('.file-accessible-source')).toHaveText('const updated = 1;');

  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Update the file @"update.js"');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(panel.locator('.file-accessible-source')).toHaveText('const updated = 2;');
  await panel.getByRole('tab', { name: 'Diff: update.js', exact: true }).click();
  await expect(panel.locator('.diff .added')).toHaveText(['+const updated = 1;', '+const updated = 2;']);
});
