import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addWebProfileEntries, browserTest as test, chooseModel, readWebProfile, openApp } from './app.ts';
import { expectPresent } from '@mini-harness/test-support';

test('child trees preserve fork ownership and can be opened, exported and deleted', async ({
  page,
  launch,
}) => {
  let leafRequests = 0;
  const parentReport = Promise.withResolvers<void>();
  const { host, paths } = await launch({
    reply: ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.role === 'tool') return 'Child accepted';
      const task = last.content.replace(/^\[agent[^\]]+\] /, '');
      if (task === 'Parent task')
        return {
          tool: 'spawn',
          args: { task: 'Child task', model: { provider: 'local-mock', id: 'mock-model' } },
        };
      if (task === 'Child task') return { tool: 'spawn', args: { task: 'Leaf task' } };
      if (task === 'Leaf task' && ++leafRequests === 1) return { overflow: 'image' };
      if (task === 'Continue from history') return { tool: 'fork', args: { task: 'Fork child' } };
      if (task === 'Fork child') return 'Fork child completed';
      if (last.content.includes('Child run ')) {
        if (messages.some(({ role, content }) => role === 'user' && content === 'Parent task'))
          parentReport.resolve();
        return 'Child report received';
      }
      return 'Leaf result';
    },
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'subagents', config: { maxDepth: 2, maxParallel: 1 } }]);
    },
  });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await page.getByRole('button', { name: 'Subagents settings' }).click();
  const toggle = page.getByRole('switch', { name: 'Allow the agent to choose models for subagents' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  const model = page.getByRole('checkbox', { name: /local-mock\/mock-model/ });
  await model.check();
  await toggle.click();
  await expect(model).toBeHidden();
  await toggle.click();
  await expect(model).toBeChecked();
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  expect(readWebProfile(paths).configuration('subagents')).toMatchObject({
    allowModelSelection: true,
    allowedModels: [{ provider: 'local-mock', id: 'mock-model' }],
  });

  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Parent task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // Wait for the nested runs, then measure delivery to the parent view.
  await parentReport.promise;
  await expect(page.getByText('Child report received', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Expand Parent task', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Child task', exact: true }).click();
  await page.getByRole('button', { name: 'Leaf task', exact: true }).click();
  const ancestors = page.getByRole('navigation', { name: 'Parent conversations' });
  await expect(ancestors.getByRole('button')).toHaveText(['Parent task', 'Child task']);
  await ancestors.getByRole('button', { name: 'Child task', exact: true }).click();
  await page.getByRole('button', { name: 'Subagents', exact: true }).click();
  await page.getByRole('button', { name: 'Open conversation: Leaf task', exact: true }).click();
  const history = page.getByRole('region', { name: 'Messages' });
  await expect(history.getByText(/^Run failed/)).toBeVisible();
  await chooseModel(page, 'mock-model');
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('Unsent leaf draft');
  await history.getByRole('button', { name: 'Retry', exact: true }).click();
  const instruction = history.locator('[data-notification]');
  await expect(instruction).toHaveCount(1);
  await instruction.locator('[data-disclosure-row]').click();
  await expect(history.getByText('Leaf task', { exact: true })).toBeVisible();
  await expect(history.locator('[data-message-role=assistant]')).toHaveText('Leaf result');
  await expect(draft).toHaveText('Unsent leaf draft');
  expect(leafRequests).toBe(1);

  const toolName = (operation: string) => page.getByText(operation, { exact: true });
  const receipt = (operation: string) =>
    history.locator('[data-tool-call]').filter({ has: toolName(operation) });
  const openReceipt = async (operation: string) => {
    const card = receipt(operation);
    const summary = card.locator('[data-disclosure-row]').first();
    await expect(card.locator('[data-disclosure-header]').first()).toHaveText(
      new RegExp(operation + '.*Accepted'),
    );
    await summary.click();
    return card;
  };
  const openChild = (card: ReturnType<typeof receipt>) =>
    card.getByRole('button', { name: 'Open child conversation' });

  await page.getByRole('button', { name: 'Parent task', exact: true }).first().click();
  await expect(history.getByText('Child report received', { exact: true })).toBeVisible();
  await history.locator('[data-execution]').first().locator('[data-disclosure-row]').first().click();
  const spawn = await openReceipt('spawn');
  await expect(spawn.getByText('Child task · Completed', { exact: true })).toBeVisible();
  await expect(openChild(spawn)).toBeVisible();
  await draft.fill('Continue from history');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(history.getByText('Child accepted', { exact: true })).toHaveCount(2);
  const forkGroup = history.locator('[data-execution]').last();
  await expect(forkGroup).toHaveAttribute('data-open', 'false');
  await forkGroup.locator('[data-disclosure-row]').first().click();
  const fork = await openReceipt('fork');
  await expect(fork.getByText('Fork child · Completed', { exact: true })).toBeVisible();
  await openChild(fork).click();
  await expect(history.getByText('Fork child completed', { exact: true })).toBeVisible();

  await history.locator('[data-execution]').first().locator('[data-disclosure-row]').first().click();
  const inherited = await openReceipt('spawn');
  await expect(inherited.getByText(/^Session .+ · Run .+$/)).toBeVisible();
  await expect(inherited.getByText('Child task · Completed', { exact: true })).toHaveCount(0);
  await expect(openChild(inherited)).toHaveCount(0);
  await expect(receipt('fork')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Subagents', exact: true })).toHaveCount(0);

  const peers = page
    .locator('#sessions button[id^="session-"]')
    .filter({ hasText: /^(Child task|Fork child)$/ });
  await expect(peers).toHaveCount(2);
  const titles = await peers.allTextContents();
  await peers.last().dragTo(peers.first(), { targetPosition: { x: 12, y: 3 } });
  await expect(peers).toHaveText(titles.reverse());

  await page.getByRole('button', { name: 'Select conversations' }).click();
  await page.getByRole('button', { name: 'Search workspaces and conversations' }).click();
  const search = page.getByRole('searchbox');
  await search.fill('Fork child completed');
  const parent = page.getByRole('checkbox', { name: 'Select Parent task', exact: true });
  await expect(parent).toBeDisabled();
  await page.getByRole('button', { name: 'Select all', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Select Fork child', exact: true })).toBeChecked();
  await expect(parent).not.toBeChecked();
  await search.press('Escape');
  await parent.check();
  await page.getByRole('checkbox', { name: 'Select Child task', exact: true }).check();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exported = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(exported.sessions).toHaveLength(4);
  const title = page.locator('#viewTitle');
  let titleAtDeletion: string | null = null;
  await page.route('**/api/sessions/delete', async (route) => {
    titleAtDeletion = await title.textContent();
    await route.continue();
  });
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Delete conversations' })).toContainText(
    'Permanently delete the selected conversations and their child conversations?',
  );
  await page
    .getByRole('dialog', { name: 'Delete conversations' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.locator('[data-session-id]')).toHaveCount(0);
  expect(titleAtDeletion).toBe('New conversation');
});
