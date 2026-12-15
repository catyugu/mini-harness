import { expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';
import { writePlugin } from '../support/plugin-fixture.ts';

test('capture execution disclosure comparison', async ({ page, launch }) => {
  const variant = process.env.EXECUTION_EVIDENCE ?? '';
  test.skip(!variant, 'One-off visual evidence');
  const done = Promise.withResolvers<void>();
  const { host } = await launch({
    reply: async ({ messages }) => {
      if (messages.at(-1)?.role === 'user')
        return {
          thinking: 'Inspect the workspace and check the project structure.',
          text: 'I am checking the workspace files before preparing the result.',
          tool: 'ls',
          args: { path: '.' },
        };
      await done.promise;
      return '### Workspace checks complete\n\nThe workspace inspection has finished. The project structure is ready for the next step.';
    },
    prepare(paths) {
      writePlugin(
        paths.plugins,
        'execution-evidence',
        `
        export const inject = ['harnessSessions'];
        export const apply = (ctx) => {
          ctx.on('runs/tool-result', async (_content, { sessionId, tool }) => {
            if (tool !== 'ls') return;
            const records = ctx.harnessSessions.records(sessionId, {
              pluginId: 'execution-evidence', instanceId: 'execution-evidence'
            });
            for (let index = 0; index < 24; index++) {
              await records.append({}, { kind: 'progress', title: 'Workspace check ' + (index + 1) + ': completed' });
            }
          });
        };
        `,
      );
      addWebProfileEntries(paths, [
        { insert: [{ id: 'execution-evidence', name: '../../plugins/execution-evidence/plugin.js' }] },
      ]);
    },
  });
  const output = join(process.cwd(), 'execution-evidence', variant);
  mkdirSync(output, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  const history = page.getByRole('region', { name: 'Messages' });
  const groups = history.locator('[data-execution]');
  const status = page.getByLabel('Session status');
  const capture = async (phase: string) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 780 });
      if (phase === 'expanded')
        await groups.last().evaluate((node) => node.scrollIntoView({ block: 'start' }));
      else await history.evaluate((node) => (node.scrollTop = node.scrollHeight));
      await page.screenshot({ path: join(output, phase + '-' + width + '.png'), animations: 'disabled' });
      console.log('Captured', variant, phase, width);
    }
  };

  try {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Inspect the workspace');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(history.getByText('Workspace check 24: completed', { exact: true })).toBeAttached();
    await expect(status).toHaveAttribute('data-state', 'running');
    if (variant === 'after') {
      await expect(groups).toHaveCount(2);
      await expect(groups.first()).toHaveAttribute('data-open', 'false');
      await expect(groups.last()).toHaveAttribute('data-open', 'true');
      await expect(groups.locator('[data-execution-parts]')).toHaveCount(1);
    }
    await capture('active');
  } finally {
    done.resolve();
  }
  await expect(page.getByRole('heading', { name: 'Workspace checks complete' })).toBeVisible();
  await expect(status).toHaveAttribute('data-state', 'completed');
  if (variant === 'after') await expect(groups.locator('[data-execution-parts]')).toHaveCount(0);
  await capture('settled');
  const group = groups.last();
  const header = group.locator('[data-disclosure-row]').first();
  if ((await group.getAttribute('data-open')) === 'true') await header.click();
  await header.click();
  await expect(group).toHaveAttribute('data-open', 'true');
  await capture('expanded');
});
