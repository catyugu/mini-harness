import { expect } from '@playwright/test';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';

test('mobile approvals render above the composer and retain message, attachment and question drafts', async ({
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
      const panes = page.locator('#composerHeader [data-disclosure]');
      await expect(panes).toHaveCount(2);
      await expect(panes.first().locator('[data-disclosure-header]')).toContainText('to answer');
      await expect(panes.nth(1).locator('[data-disclosure-header]')).toContainText('to answer');
      await panes.nth(1).locator('[data-disclosure-row]').click();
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

      const approval = page.locator('#composerHeader [data-approval]');
      const deny = approval.getByRole('button', { name: 'Deny', exact: true });
      await expect(deny).toBeVisible();
      await expect(approval).toBeVisible();
      const countdown = approval.getByRole('timer');
      await expect(countdown).toHaveText(/^\d+ s remaining$/);
      const before = Number.parseInt(await countdown.innerText());
      await expect.poll(async () => Number.parseInt(await countdown.innerText())).toBeLessThan(before);
      const indicator = page.getByRole('img', { name: 'Waiting for user', exact: true });
      await expect(indicator.locator('[data-state]')).toHaveAttribute('data-state', 'warning');
      await expect(prompt).toBeVisible();
      await expect(prompt).toHaveText('Keep this message');
      await expect(page.locator('#composerHeader > [data-approval-stop]')).toBeVisible();
      await expect(page.locator('#stop')).toHaveCount(0);
      await expect(panes.first().getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await deny.click();
      await expect(prompt).toHaveText('Keep this message');
      await expect(page.getByText('draft.txt', { exact: true })).toBeVisible();
      await expect(custom).toHaveValue(' My scope ');
      await panes.first().getByRole('button', { name: 'Submit', exact: true }).click();
      const history = page.getByRole('region', { name: 'Messages' });
      await history.getByRole('button', { name: 'Question answered', exact: true }).click();
      await expect(history).toContainText('My scope');
    } finally {
      promptReady();
    }
  });
});

test('the composer and approval swap the stop control by input state', async ({ page, launch }) => {
  const { promise: waiting, resolve: release } = Promise.withResolvers<void>();
  const { host } = await launch({
    reply: async ({ messages }) => {
      const last = messages.at(-1);
      if (last?.content === 'Request approval' && last.role === 'user')
        return { tool: 'terminal_open', args: {} };
      if (last?.role === 'tool') return 'After approval';
      await waiting;
      return 'Waited';
    },
  });
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const approvalStop = page.locator('#composerHeader > [data-approval-stop]');
  const composerStop = page.locator('#stop');

  await prompt.fill('Wait for release');
  await send.click();
  await expect(composerStop).toBeVisible();
  await prompt.fill('Draft while the run is active');
  await expect(composerStop).toHaveCount(0);
  await expect(approvalStop).toHaveCount(0);
  release();
  await expect(page.locator('[data-message-role=assistant]').last()).toHaveText('Waited');

  await prompt.fill('Request approval');
  await send.click();
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  await expect(composerStop).toBeVisible();
  await expect(approvalStop).toHaveCount(0);
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]').last()).toHaveText('After approval');

  await prompt.fill('Request approval');
  await send.click();
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  await prompt.fill('Stop draft');
  await expect(approvalStop).toBeVisible();
  await expect(composerStop).toHaveCount(0);
  await approvalStop.getByRole('button', { name: 'Stop response' }).click();
  await expect(page.locator('[data-approval]')).toHaveCount(0);
  await expect(composerStop).toHaveCount(0);
});
