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
      await expect(page.locator('#composerHeader .approval-card')).toBeVisible();
      const countdown = page.locator('.approval-countdown');
      await expect(countdown).toHaveText(/^\d+ s remaining$/);
      const before = Number.parseInt(await countdown.innerText());
      await expect.poll(async () => Number.parseInt(await countdown.innerText())).toBeLessThan(before);
      await expect(page.locator('.session-indicator[data-state=waiting]')).toHaveCount(1);
      await expect(prompt).toBeVisible();
      await expect(prompt).toHaveText('Keep this message');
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
