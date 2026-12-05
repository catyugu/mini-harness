import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import { browserTest as test, readWebProfile } from '../support/browser.ts';
import { expectPresent } from '../support/required.ts';

test('delegated conversations can be opened, exported and deleted with their parent', async ({
  page,
  launch,
}) => {
  const { host, paths } = await launch({
    reply: ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.role === 'tool') return 'Delegation complete';
      if (last.content === 'Parent task') return { tool: 'delegate', args: { task: 'Child task' } };
      if (last.content.replace(/^\[agent[^\]]+\] /, '') === 'Child task')
        return { tool: 'delegate', args: { task: 'Leaf task' } };
      if (last.content.includes('Child run completed')) return 'Child report received';
      return 'Leaf result';
    },
    prepare(paths) {
      writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), {
        plugins: [{ id: 'subagents', config: { maxDepth: 2, maxParallel: 1, model: null } }],
      });
    },
  });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await page.getByRole('button', { name: 'Subagents settings' }).click();
  const childModel = page.getByRole('button', { name: 'Child model' });
  await expect(childModel).toHaveText('Inherit parent model');
  await childModel.click();
  await page.getByRole('option', { name: /Mock Model/ }).click();
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  expect(readWebProfile(paths).configuration('subagents')).toMatchObject({
    model: { provider: 'local-mock', id: 'mock-model' },
  });

  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Parent task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Child report received', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Expand Parent task', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Child task', exact: true }).click();
  await page.getByRole('button', { name: 'Leaf task', exact: true }).click();
  const ancestors = page.getByRole('navigation', { name: 'Parent conversations' });
  await expect(ancestors.getByRole('button')).toHaveText(['Parent task', 'Child task']);
  await ancestors.getByRole('button', { name: 'Child task', exact: true }).click();
  await page.locator('.subagent-tasks').getByRole('button', { name: 'Subagents', exact: true }).click();
  await page.getByRole('button', { name: 'Open conversation: Leaf task', exact: true }).click();
  await expect(page.locator('.message.assistant')).toHaveText('Leaf result');

  await page.getByRole('button', { name: 'Select conversations' }).click();
  await page.getByRole('checkbox', { name: 'Select Parent task', exact: true }).check();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exported = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(exported.sessions).toHaveLength(3);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete conversations' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.locator('.session-row')).toHaveCount(0);
});
