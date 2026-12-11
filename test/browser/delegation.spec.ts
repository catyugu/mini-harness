import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  addWebProfileEntries,
  browserTest as test,
  chooseModel,
  readWebProfile,
  openApp,
} from '../support/browser.ts';
import { expectPresent } from '../support/required.ts';

test('child conversations can be opened, exported and deleted with their parent', async ({
  page,
  launch,
}) => {
  let leafRequests = 0;
  const { host, paths } = await launch({
    reply: ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.role === 'tool') return 'Child accepted';
      const task = last.content.replace(/^\[agent[^\]]+\] /, '');
      if (task === 'Parent task') return { tool: 'spawn', args: { task: 'Child task' } };
      if (task === 'Child task')
        return { tool: 'spawn', args: { task: 'Leaf task', provider: 'missing-provider' } };
      if (task === 'Leaf task') leafRequests++;
      if (last.content.includes('Child run ')) return 'Child report received';
      return 'Leaf result';
    },
    prepare(paths) {
      addWebProfileEntries(paths, [
        { id: 'subagents', config: { maxDepth: 2, maxParallel: 1, model: null } },
      ]);
    },
  });
  await openApp(page, host);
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
  const history = page.getByRole('region', { name: 'Messages' });
  await expect(history.getByText(/^Run failed/)).toBeVisible();
  await chooseModel(page, 'local-mock mock-model');
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('Unsent leaf draft');
  await history.getByRole('button', { name: 'Retry', exact: true }).click();
  const instruction = history.locator('.async-message').filter({
    has: page.getByText('Leaf task', { exact: true }),
  });
  await expect(instruction).toHaveCount(1);
  await instruction.locator('summary').click();
  await expect(history.getByText('Leaf task', { exact: true })).toBeVisible();
  await expect(history.locator('.message.assistant')).toHaveText('Leaf result');
  await expect(draft).toHaveText('Unsent leaf draft');
  expect(leafRequests).toBe(1);

  await page.getByRole('button', { name: 'Select conversations' }).click();
  await page.getByRole('checkbox', { name: 'Select Parent task', exact: true }).check();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const exported = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(exported.sessions).toHaveLength(3);
  const title = page.locator('.conversation-header').getByRole('heading', { level: 1 });
  let titleAtDeletion: string | null = null;
  await page.route('**/api/sessions/delete', async (route) => {
    titleAtDeletion = await title.textContent();
    await route.continue();
  });
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete conversations' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.locator('.session-row')).toHaveCount(0);
  expect(titleAtDeletion).toBe('New conversation');
});

test('forked history shows past child receipts without navigation to a sibling', async ({ page, launch }) => {
  const { host } = await launch({
    reply: ({ messages }) => {
      const last = expectPresent(messages.at(-1), 'model message');
      if (last.role === 'tool') return 'Child accepted';
      const task = last.content.replace(/^\[agent[^\]]+\] /, '');
      if (task === 'Begin cooperation') return { tool: 'spawn', args: { task: 'First child' } };
      if (task === 'Continue from history') return { tool: 'fork', args: { task: 'Fork child' } };
      if (task === 'First child') return 'First child completed';
      if (task === 'Fork child') return 'Fork child completed';
      return 'Child report received';
    },
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'subagents' }]);
    },
  });
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const history = page.getByRole('region', { name: 'Messages' });
  const toolName = (operation: string) => page.locator('.ui-record-label[title="' + operation + '"]');
  const receipt = (operation: string) => history.locator('.tool-card').filter({ has: toolName(operation) });
  const openReceipt = async (operation: string) => {
    const card = receipt(operation);
    const summary = card.locator(':scope > summary');
    const title = operation === 'spawn' ? 'Start subagent' : 'Fork subagent';
    await expect(summary).toHaveText(new RegExp(title + '.*Accepted'));
    await summary.click();
    return card;
  };
  const openChild = (card: ReturnType<typeof receipt>) =>
    card.getByRole('button', { name: 'Open child conversation' });

  await prompt.fill('Begin cooperation');
  await send.click();
  await expect(history.getByText('Child report received', { exact: true })).toBeVisible();
  const spawn = await openReceipt('spawn');
  await expect(spawn.getByText('First child · Completed', { exact: true })).toBeVisible();
  await expect(openChild(spawn)).toBeVisible();

  await prompt.fill('Continue from history');
  await send.click();
  const fork = await openReceipt('fork');
  await expect(fork.getByText('Fork child · Completed', { exact: true })).toBeVisible();
  await openChild(fork).click();
  await expect(history.getByText('Fork child completed', { exact: true })).toBeVisible();

  const inherited = await openReceipt('spawn');
  await expect(inherited.getByText(/^Session .+ · Run .+$/)).toBeVisible();
  await expect(inherited.getByText('First child · Completed', { exact: true })).toHaveCount(0);
  await expect(openChild(inherited)).toHaveCount(0);
  await expect(receipt('fork')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Subagents', exact: true })).toHaveCount(0);
});
