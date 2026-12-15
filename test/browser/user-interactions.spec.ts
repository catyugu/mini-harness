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
      const execution = page.locator('[data-execution]').last();
      await expect(execution).toHaveAttribute('data-open', 'true');
      await execution.locator('[data-disclosure-row]').first().click();
      await expect(execution.locator('[data-execution-parts]')).toHaveCount(0);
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
      const questionGroup = history.locator('[data-execution]').first();
      await expect(questionGroup).toHaveAttribute('data-open', 'false');
      await questionGroup.locator('[data-disclosure-row]').first().click();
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
        return {
          tool: 'terminal_open',
          args: {},
          text: 'Preparing the terminal.',
          thinking: 'Check whether approval is required.',
        };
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
  const turns = page.locator('[data-message-row=assistant]');
  const actions = (turn: ReturnType<typeof turns.last>) =>
    turn.getByRole('group', { name: 'Message actions' });

  await prompt.fill('Wait for release');
  await send.click();
  await expect(composerStop).toBeVisible();
  await prompt.fill('Draft while the run is active');
  await expect(composerStop).toHaveCount(0);
  await expect(approvalStop).toHaveCount(0);
  release();
  await expect(page.locator('[data-message-role=assistant]').last()).toHaveText('Waited');
  await expect(actions(turns.last())).toHaveCount(1);
  await expect(turns.last().locator('[data-reasoning]')).toHaveCount(0);

  await prompt.fill('Request approval');
  await send.click();
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  const active = turns.last().locator('[data-execution]').last();
  await expect(active).toHaveAttribute('data-open', 'true');
  await active.locator('[data-disclosure-row]').first().click();
  await expect(active.locator('[data-execution-parts]')).toHaveCount(0);
  await expect(composerStop).toBeVisible();
  await expect(approvalStop).toHaveCount(0);
  await expect(actions(turns.last())).toHaveCount(0);
  await expect(actions(turns.first())).toHaveCount(1);
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]').last()).toHaveText('After approval');

  await prompt.fill('Request approval');
  await send.click();
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  await prompt.fill('Stop draft');
  await expect(approvalStop).toBeVisible();
  await expect(composerStop).toHaveCount(0);
  await approvalStop.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('[data-approval]')).toHaveCount(0);
  await expect(composerStop).toHaveCount(0);
  await expect(page.getByLabel('Session status')).toHaveAttribute('data-state', 'cancelled');
  await expect(turns.last()).toContainText('Preparing the terminal.');
  await expect(turns.last().locator('[data-execution][data-open=true]')).toHaveCount(0);
  await expect(page.locator('[data-run-termination]')).toBeVisible();
  await turns.last().locator('[data-execution]').first().locator('[data-disclosure-row]').first().click();
  await expect(turns.last().locator('[data-reasoning] [data-disclosure-preview]')).toHaveText(
    'Check whether approval is required.',
  );
  await expect(actions(turns.last())).toHaveCount(1);
  await expect(turns.last().getByRole('button', { name: 'Copy message', exact: true })).toHaveCount(0);
});

test('single answers and skips advance through questions without submitting', async ({ page, launch }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const { host } = await launch({
    reply: ({ messages }) => {
      if (messages.at(-1)?.role !== 'user') return 'Continued after answers';
      return {
        tool: 'ask_user_question',
        args: {
          questions: [
            {
              text: 'Choose scope',
              selection: 'single',
              options: [{ label: 'Scope A' }, { label: 'Scope B' }],
              recommended: [1],
            },
            {
              text: 'Choose features',
              selection: 'multiple',
              options: [{ label: 'Feature A' }, { label: 'Feature B' }],
              recommended: [0],
            },
            {
              text: 'Choose custom output',
              selection: 'single',
              options: [{ label: 'Default output' }],
              recommended: [0],
            },
            {
              text: 'Choose final answer',
              selection: 'single',
              options: [{ label: 'Final choice' }],
              recommended: [0],
            },
          ],
        },
      };
    },
  });
  await openApp(page, host);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Ask questions');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const pane = page.locator('#composerHeader [data-disclosure]');
  const previous = pane.getByRole('button', { name: 'Previous question', exact: true });
  const next = pane.getByRole('button', { name: 'Next question', exact: true });
  const skip = pane.getByRole('button', { name: 'Skip question', exact: true });
  const undo = pane.getByRole('button', { name: 'Undo skip', exact: true });
  const submit = pane.getByRole('button', { name: 'Submit', exact: true });
  const pageNumber = (number: number) => pane.getByText(`${number} of 4`, { exact: true });

  await expect(pageNumber(1)).toBeVisible();
  await pane.getByRole('radio', { name: 'Scope A', exact: true }).click();
  await expect(pageNumber(2)).toBeVisible();
  await pane.getByRole('checkbox', { name: /Feature A/ }).check();
  await pane.getByRole('checkbox', { name: 'Feature B', exact: true }).check();
  await expect(pageNumber(2)).toBeVisible();
  await previous.click();
  await expect(pane.getByRole('radio', { name: 'Scope A', exact: true })).toBeChecked();
  await next.click();
  await expect(pane.getByRole('checkbox', { name: /Feature A/ })).toBeChecked();
  await expect(pane.getByRole('checkbox', { name: 'Feature B', exact: true })).toBeChecked();
  await skip.click();
  await expect(pageNumber(3)).toBeVisible();
  await previous.click();
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(pageNumber(2)).toBeVisible();
  await skip.click();
  await expect(pageNumber(3)).toBeVisible();

  await pane.getByRole('button', { name: 'Add a custom answer', exact: true }).click();
  await pane.getByRole('textbox', { name: 'Custom answer' }).fill('My output');
  await expect(pageNumber(3)).toBeVisible();
  await next.click();
  await expect(pageNumber(4)).toBeVisible();
  await pane.getByRole('radio', { name: /Final choice/ }).check();
  await expect(pageNumber(4)).toBeVisible();
  await expect(submit).toBeEnabled();
  await skip.click();
  await expect(undo).toBeVisible();
  await expect(pageNumber(4)).toBeVisible();
  await expect(submit).toBeEnabled();
  await undo.click();
  await expect(pageNumber(4)).toBeVisible();
  await expect(submit).toBeDisabled();
  await pane.getByRole('radio', { name: /Final choice/ }).check();
  await expect(next).toBeDisabled();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText('Continued after answers', { exact: true })).toBeVisible();
});
