import { expectPresent } from '../support/required.ts';
import { expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { checkpointFixture } from '../support/mock-provider.ts';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import { browserTest as test } from '../support/browser.ts';
import { writePlugin } from '../support/plugin-fixture.ts';

test('renders Markdown, tool output and checkpoint records in history', async ({ page, launch }) => {
  const { host } = await launch({
    reply: async ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.content.startsWith('Add latest notes')) return 'Added notes';
      if (last.content.startsWith('Write a continuation checkpoint')) return checkpointFixture;
      if (last.role === 'user')
        return {
          tool: 'ls',
          args: { path: '.' },
          text: 'Checking the workspace',
          thinking: last.content.startsWith('Show a result') ? 'Inspect the workspace first.' : undefined,
          callId: 'reused-tool',
        };
      return [
        '### Workspace',
        '```text\nExample\n```',
        '- [x] Complete\n  - Plain nested item\n- [ ] Pending\n\n  A second paragraph\n- Plain item',
        '<img src=x onerror="alert(1)">',
        '<p class="overlay">A tool note</p><input type="checkbox" checked>',
        '<ul><li><input type="text" value="Removed">Another item</li></ul>',
      ].join('\n\n');
    },
    prepare(paths) {
      writeFileSync(join(paths.cwd, 'sample.txt'), 'A second tool result');
      const folder = writePlugin(
        paths.plugins,
        'bad-renderer',
        {},
        `
    export const inject = ["harnessSessions"];
    export const apply = (ctx) => {
          ctx.on("runs/tool-result", async (_content, { sessionId, tool }) => {
            if (tool === 'ls') await ctx.harnessSessions.records(sessionId, {
              pluginId: 'bad-renderer', instanceId: 'bad-renderer'
            }).append({}, { kind: 'progress', title: 'Tool progress record' });
          });
        };
    `,
      );
      writeFileSync(
        join(folder, 'web.js'),
        `
    import { toolCard, toolRecordOwner } from "mini-harness/conversation/tool-record";
    export const inject = ["miniMessages"];

    export const apply = (ctx) => {
          ctx.effect(() => ctx.miniMessages.registerRecord(toolRecordOwner, 'ls', toolCard({ body: (_tool, signal) => {
            document.body.dataset.activeFailedRenderers = String(Number(document.body.dataset.activeFailedRenderers ?? 0) + 1);
            signal.addEventListener('abort', () => {
              document.body.dataset.activeFailedRenderers = String(Number(document.body.dataset.activeFailedRenderers) - 1);
            }, { once: true });
            throw new Error('broken fixture tool renderer');
          } })));
        };
    `,
      );
      writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), {
        plugins: [{ id: 'bad-renderer', name: '../../plugins/bad-renderer', client: true }],
      });
    },
  });
  const failures: string[] = [],
    unhandled: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('broken fixture tool renderer'))
      failures.push(message.text());
  });
  page.on('pageerror', (error) => {
    unhandled.push(error.message);
  });
  await page.goto(host.url + '/#token=' + host.token);
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill('Show a result ' + 'Workspace notes. '.repeat(300));
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible();
  await expect(page.locator('.code-block code')).toHaveText('Example');
  await expect(page.locator('.message img, .message .overlay')).toHaveCount(0);
  await expect(page.getByText('A tool note')).toBeVisible();
  const tasks = page.locator('.message').getByRole('checkbox');
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toBeChecked();
  await expect(tasks.last()).not.toBeChecked();
  await expect(tasks.first()).toBeDisabled();
  await expect(tasks.last()).toBeDisabled();
  const withoutMarker = page.locator('.message li').filter({
    has: page.locator(':scope > input, :scope > p > input'),
  });
  await expect(withoutMarker.first()).toHaveCSS('list-style-type', 'none');
  await expect(page.getByText('Plain nested item', { exact: true })).not.toHaveCSS('list-style-type', 'none');
  await expect(page.getByText('Plain item', { exact: true }).locator('..')).toHaveCSS(
    'list-style-type',
    'disc',
  );
  await expect(page.locator('.message input')).toHaveCount(2);
  await expect(page.locator('.tool-card summary')).toContainText('ls');
  await expect(page.locator('.tool-card summary')).toContainText('Done');
  const reasoning = page.locator('.assistant-reasoning');
  const reasonHeader = reasoning.locator('summary');
  await expect(reasonHeader).toHaveText('Reasoning');
  await expect(reasoning.locator('p')).toBeHidden();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toHaveText('Inspect the workspace first.');
  await expect(reasoning.locator('p')).toBeVisible();
  await reasonHeader.click();
  await expect(reasoning.locator('p')).toBeHidden();
  expect(failures.length).toBeGreaterThan(0);
  expect(unhandled).toEqual([]);
  await expect(page.locator('body')).toHaveAttribute('data-active-failed-renderers', '0');

  const prompt = page.getByRole('textbox', { name: 'Message' });
  await prompt.fill('Add latest notes. ' + 'More workspace details. '.repeat(300));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Added notes', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'completed');
  await prompt.fill('  /compact  ');
  await prompt.press('Enter');
  const checkpoint = page.getByText('Context compacted', { exact: true });
  const checkpointHeading = page.getByRole('heading', { name: 'Goal and constraints' });
  await expect(checkpoint).toBeVisible();
  await expect(checkpointHeading).toBeHidden();
  await checkpoint.click();
  await expect(checkpointHeading).toBeVisible();
  await page.reload();
  await expect(checkpoint).toBeVisible();
  await checkpoint.click();
  await expect(checkpointHeading).toBeVisible();
});
