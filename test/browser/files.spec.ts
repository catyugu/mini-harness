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
  await expect(preview.getByRole('checkbox', { checked: true })).toBeDisabled();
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

test('file tool cards replay mutations and refresh workspace views', async ({ page, launch }) => {
  const files = [
    'workspace-panel-overview-with-a-long-filename.md',
    'deployment-configuration-reference.txt',
  ];
  const written = 'const updated = 2;\n';
  const longPath = './'.repeat(230) + 'update.js';
  const { host } = await launch({
    reply: ({ messages }) => {
      const last = messages.at(-1);
      if (last?.role === 'tool') return 'Done';
      if (last?.content === 'Edit twice')
        return {
          tool: 'edit',
          args: {
            path: 'update.js',
            edits: [
              { oldText: written, newText: 'const updated = 3;\nconst following = 4;\n' },
              { oldText: 'const following = 4;', newText: 'const following = 5;' },
            ],
          },
        };
      if (last?.content === 'Fail to edit')
        return {
          tool: 'edit',
          args: { path: longPath, edits: [{ oldText: 'missing', newText: 'Never applied' }] },
        };
      return { tool: 'write', args: { path: 'update.js', content: written } };
    },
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
  await home.click();
  await panel.getByRole('button', { name: /Git changes/ }).click();
  const changes = panel.getByRole('tabpanel', { name: 'Git changes', exact: true });
  await changes.getByRole('button', { name: files[0] }).click();
  await activeTab(`Diff: ${files[0]}`);
  await tab('Git changes').click();
  await changes.getByRole('button', { name: 'update.js' }).click();
  await activeTab('Diff: update.js');
  const diff = panel
    .getByRole('tabpanel', { name: 'Diff: update.js', exact: true })
    .locator('.ui-diff [data-tone=added]');
  await expect(diff).toHaveText(['+const updated = 1;']);

  await tab('Files').click();
  await panel.getByRole('button', { name: 'update.js', exact: true }).click();
  await activeTab('update.js');
  const source = panel
    .getByRole('tabpanel', { name: 'update.js', exact: true })
    .locator('.file-accessible-source');
  await expect(source).toHaveText('const updated = 1;');
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const card = (operation: string, path: string) =>
    page
      .getByRole('region', { name: 'Messages' })
      .locator('.tool-card')
      .filter({ has: page.locator('summary').getByText(operation, { exact: true }) })
      .filter({ has: page.locator('summary').getByText(path, { exact: true }) });
  const write = card('write', 'update.js');
  await send('Update the file @"update.js"');
  await expect(source).toHaveText('const updated = 2;');
  await tab('Diff: update.js').click();
  await activeTab('Diff: update.js');
  await expect(diff).toHaveText(['+const updated = 1;', '+const updated = 2;']);
  await expect(write.locator('summary')).toContainText('Done');
  await write.locator('summary').click();
  await expect(write.locator('pre').first()).toHaveJSProperty('textContent', written);

  await tab('Diff: update.js').press('Home');
  await activeTab('Files');
  await tab('Files').press('End');
  await activeTab('update.js');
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
  await open.click();
  await activeTab('update.js');

  await send('Edit twice');
  const edit = card('edit', 'update.js');
  const editRows = edit.locator('.ui-diff [data-tone]');
  const replacements = [
    '-const updated = 2;',
    '+const updated = 3;',
    '+const following = 4;',
    '-const following = 4;',
    '+const following = 5;',
  ];
  await expect(edit.locator('summary')).toContainText('+3 −2');
  await edit.locator('summary').click();
  await expect(editRows).toHaveText(replacements);
  await expect(source).toHaveText('const updated = 3; const following = 5;');

  await send('Fail to edit');
  const failed = card('edit', longPath);
  await expect(failed.locator('summary')).toContainText('Failed');
  await failed.locator('summary').click();
  await expect(failed.getByText('Text to replace was not found in ' + longPath)).toBeVisible();
  await expect(failed.locator('.ui-diff')).toHaveCount(0);

  await page.reload();
  await activeTab('update.js');
  await expect(source).toHaveText('const updated = 3; const following = 5;');
  await write.locator('summary').click();
  await expect(write.locator('pre').first()).toHaveJSProperty('textContent', written);
  await edit.locator('summary').click();
  await expect(editRows).toHaveText(replacements);
});

async function expectActiveTab(tabs: Locator, name: string) {
  const active = tabs.getByRole('tab', { name, exact: true, selected: true });
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.getByRole('button', { name: `Close tab ${name}`, exact: true })).toBeInViewport({
    ratio: 0.99,
  });
}
