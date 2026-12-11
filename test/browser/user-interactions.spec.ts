import { expect } from '@playwright/test';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';

test('the approval card counts down from the configured deadline', async ({ page, launch }) => {
  const { host } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.content === 'Request approval' ? { tool: 'terminal_open', args: {} } : 'Continued',
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'approval', config: { timeoutMs: 120000 } }]);
    },
  });
  await page.clock.install();
  await openApp(page, host);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Request approval');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const countdown = page.getByRole('timer');
  await expect(countdown).toHaveText('Expires in 120 s', { timeout: 20000 });
  await page.clock.fastForward(1000);
  await expect(countdown).toHaveText('Expires in 119 s', { timeout: 10000 });
  const refreshed = Promise.withResolvers<void>();
  const continued = Promise.withResolvers<void>();
  await page.route('**/api/approvals', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await refreshed.promise;
    await route.continue();
    continued.resolve();
  });
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(countdown).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toHaveCount(0);
  refreshed.resolve();
  await continued.promise;
  await page.unroute('**/api/approvals');
});

test('an elapsed approval stops showing before the server refresh', async ({ page, launch }) => {
  const { host } = await launch({
    reply: ({ messages }) =>
      messages.at(-1)?.content === 'Request approval' ? { tool: 'terminal_open', args: {} } : 'Continued',
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'approval', config: { timeoutMs: 120000 } }]);
    },
  });
  await page.clock.install();
  await openApp(page, host);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Request approval');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText('Expires in 120 s', { timeout: 20000 });
  await page.clock.fastForward(120000);
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toHaveCount(0);
});

test('mobile approvals replace the composer and retain message, attachment and question drafts', async ({
  page,
  launch,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const { promise: waitForDraft, resolve: promptReady } = Promise.withResolvers<void>();
  await launch({
    reply: async ({ messages }) => {
      const text = messages.at(-1)?.content;
      if (text === 'Ask questions')
        return {
          tools: ['Choose scope', 'Choose output'].map((text) => ({
            tool: 'ask_user_question',
            args: {
              questions: [
                {
                  text,
                  selection: 'single',
                  options: [{ label: 'Alternative' }, { label: 'Recommended choice' }],
                  recommended: [1],
                },
              ],
            },
          })),
        };
      if (text === 'Request approval') {
        await waitForDraft;
        return { tool: 'terminal_open', args: {} };
      }
      return 'Continued';
    },
    prepare(paths) {
      addWebProfileEntries(paths, [{ id: 'questions', config: { waitSeconds: 1 } }]);
    },
  }).then(async ({ host }) => {
    try {
      await openApp(page, host);
      const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
      const send = page.getByRole('button', { name: 'Send', exact: true });
      const sendPrompt = async (text: string) => {
        await prompt.fill(text);
        await send.click();
      };
      await sendPrompt('Ask questions');
      const panes = page.locator('#composerHeader details');
      await expect(panes).toHaveCount(2);
      await expect(panes.first().locator('summary')).toContainText('to answer');
      await expect(panes.nth(1).locator('summary')).toContainText('to answer');
      await panes.nth(1).locator('summary').click();
      const custom = panes.first().getByRole('textbox', { name: 'Custom answer' });
      await expect(panes.first().getByRole('radio').last()).toHaveAccessibleName(/Recommended choice/);
      await panes.first().getByRole('button', { name: 'Add a custom answer' }).click();
      await custom.fill('   ');
      await expect(panes.first().getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await custom.fill(' My scope ');

      await sendPrompt('Request approval');
      await expect(prompt).not.toHaveText('Request approval');
      await prompt.fill('Keep this message');
      await page.locator('#composer input[type=file]').setInputFiles({
        name: 'draft.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Draft attachment'),
      });
      await expect(page.getByText('draft.txt', { exact: true })).toBeVisible();
      promptReady();

      const deny = page.getByRole('button', { name: 'Deny', exact: true });
      await expect(deny).toBeVisible();
      await expect(page.locator('.session-indicator[data-state=waiting]')).toHaveCount(1);
      await expect(prompt).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
      await expect(panes.first().getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await deny.click();
      await expect(prompt).toHaveText('Keep this message');
      await expect(page.getByText('draft.txt', { exact: true })).toBeVisible();
      await expect(custom).toHaveValue(' My scope ');
      await panes.first().getByRole('button', { name: 'Submit', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Messages' })).toContainText('My scope');
    } finally {
      promptReady();
    }
  });
});
