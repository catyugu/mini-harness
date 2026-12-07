import { expect } from '@playwright/test';
import { addWebProfileEntries, browserTest as test } from '../support/browser.ts';

test.use({ locale: 'zh-CN' });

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
      await page.goto(host.url + '/#token=' + host.token);
      const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
      const send = page.getByRole('button', { name: 'Send', exact: true });
      const sendPrompt = async (text: string) => {
        await prompt.fill(text);
        await send.click();
      };
      await sendPrompt('Ask questions');
      const panes = page.locator('#composerHeader details');
      await expect(panes).toHaveCount(2);
      await expect(panes.first().locator('summary')).toContainText('Pending');
      await expect(panes.nth(1).locator('summary')).toContainText('Pending');
      await panes.nth(1).locator('summary').click();
      const custom = panes.first().getByRole('textbox', { name: 'Custom answer' });
      await expect(panes.first().getByRole('radio').first()).toHaveAccessibleName(/Recommended choice/);
      await custom.fill('My scope');
      const scroll = await page.locator('#composerHeader').evaluate((node) => ({
        height: node.clientHeight,
        content: node.scrollHeight,
        viewport: innerHeight,
      }));
      expect(scroll.height).toBeLessThanOrEqual(Math.ceil(scroll.viewport * 0.3));
      expect(scroll.content).toBeGreaterThan(scroll.height);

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
      await expect(prompt).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
      await expect(panes.first().getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
      await deny.click();
      await expect(prompt).toHaveText('Keep this message');
      await expect(page.getByText('draft.txt', { exact: true })).toBeVisible();
      await expect(custom).toHaveValue('My scope');
      await panes.first().getByRole('button', { name: 'Submit', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Messages' })).toContainText('My scope');
    } finally {
      promptReady();
    }
  });
});
