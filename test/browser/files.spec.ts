import { expect, type Locator } from '@playwright/test';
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
  const files = [
    'workspace-panel-overview-with-a-long-filename.md',
    'deployment-configuration-reference.txt',
  ];
  const { host } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.role === 'tool'
        ? 'Done'
        : { tool: 'write', args: { path: 'update.js', content: 'const updated = 2;\n' } },
    prepare({ cwd }) {
      writeFileSync(join(cwd, 'update.js'), 'const updated = 1;\n');
      for (const file of files) writeFileSync(join(cwd, file), `Content of ${file}\n`);
      execFileSync('git', ['init', '--quiet'], { cwd });
      execFileSync('git', ['add', 'update.js'], { cwd });
    },
  });
  await page.setViewportSize({ width: 1264, height: 900 });
  await page.goto(host.url + '/#token=' + host.token);
  const open = page.getByRole('button', { name: 'Open workspace panel', exact: true });
  await open.click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  const tabs = panel.getByRole('tablist', { name: 'Workspace tabs' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  const home = panel.getByRole('button', { name: 'Workspace panel home', exact: true });
  const close = panel.getByRole('button', { name: 'Close workspace panel', exact: true });
  const activeTab = (name: string) => expectActiveTab(tabs, name);
  await panel.getByRole('button', { name: /Workspace files/ }).click();
  for (const file of files) {
    await tab('Files').click();
    await panel.getByRole('button', { name: file, exact: true }).click();
    await activeTab(file);
  }
  await expect.poll(() => tabs.evaluate((strip) => strip.scrollWidth - strip.clientWidth)).toBeGreaterThan(0);
  await expect(home).toHaveCount(1);
  await expect(home).toBeInViewport({ ratio: 0.99 });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  const homeBounds = await home.boundingBox();
  const closeBounds = await close.boundingBox();
  if (!homeBounds || !closeBounds) throw new Error('Missing workspace panel controls');
  expect(homeBounds.x + homeBounds.width).toBeCloseTo(closeBounds.x);

  await home.click();
  await panel.getByRole('button', { name: /Git changes/ }).click();
  const changes = panel.getByRole('tabpanel', { name: 'Git changes', exact: true });
  await changes.getByRole('button', { name: files[0] }).click();
  await activeTab(`Diff: ${files[0]}`);
  await tab('Git changes').click();
  await changes.getByRole('button', { name: 'update.js' }).click();
  await activeTab('Diff: update.js');
  const diff = panel.getByRole('tabpanel', { name: 'Diff: update.js', exact: true }).locator('.diff .added');
  await expect(diff).toHaveText(['+const updated = 1;']);

  await tab('Files').click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await activeTab('update.js');
  await expect.poll(() => tab('update.js').evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  const source = panel
    .getByRole('tabpanel', { name: 'update.js', exact: true })
    .locator('.file-accessible-source');
  await expect(source).toHaveText('const updated = 1;');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Update the file @"update.js"');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(source).toHaveText('const updated = 2;');
  await tab('Diff: update.js').click();
  await activeTab('Diff: update.js');
  await expect(diff).toHaveText(['+const updated = 1;', '+const updated = 2;']);

  await tab('Diff: update.js').press('Home');
  await activeTab('Files');
  await expect(tab('Files')).toBeFocused();
  await tab('Files').press('End');
  await activeTab('update.js');
  await expect(tab('update.js')).toBeFocused();
  await page.setViewportSize({ width: 1140, height: 900 });
  await expect(panel).toHaveCSS('width', '280px');
  await activeTab('update.js');
  await page.setViewportSize({ width: 1264, height: 900 });
  await expect(panel).toHaveCSS('width', '380px');

  await tabs.evaluate((strip) => (strip.scrollLeft = 0));
  await expect(tab('update.js')).not.toBeInViewport();
  await expect(home).toBeInViewport({ ratio: 0.99 });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await close.click();
  await expect(open).toBeFocused();
  await open.click();
  await activeTab('update.js');
  await expect(close).toBeFocused();

  await page.reload();
  await expect(tabs.getByRole('tab')).toHaveText([
    'Files',
    ...files,
    'Git changes',
    `Diff: ${files[0]}`,
    'Diff: update.js',
    'update.js',
  ]);
  await activeTab('update.js');
  await expect(source).toHaveText('const updated = 2;');
});

async function expectActiveTab(tabs: Locator, name: string) {
  const active = tabs.getByRole('tab', { name, exact: true, selected: true });
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.getByRole('button', { name: `Close tab ${name}`, exact: true })).toBeInViewport({
    ratio: 0.99,
  });
}
