import { expect } from '@playwright/test';
import { browserTest as test } from '../support/browser.ts';

test('questions and terminal approvals share panels and preserve a paged draft', async ({ page, launch }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const { host } = await launch({
    reply: ({ messages }) => {
      const last = messages.at(-1);
      if (last?.content === 'Ask and open terminal')
        return {
          tool: 'ask_user_question',
          args: {
            mode: 'non_blocking',
            questions: [
              { id: 'choice', text: 'Pick a version', selection: 'single', options: [{ label: 'Stable' }] },
              {
                id: 'extras',
                text: 'Pick extras',
                selection: 'multiple',
                options: [{ label: 'Docs' }, { label: 'Tests' }],
              },
              { id: 'notes', text: 'Any notes?', selection: 'single', options: [] },
            ],
          },
        };
      if (last?.role === 'tool' && last.content.includes('"status":"pending"'))
        return { tool: 'terminal_open', args: {} };
      return 'Continued';
    },
  });
  await page.goto(host.url + '/#token=' + host.token);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Ask and open terminal');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const question = page.getByText('User questions', { exact: true });
  const approval = page.getByText('Interactive terminal', { exact: true });
  await expect(question).toBeVisible();
  await expect(approval).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fork conversation here' })).toBeVisible();
  const custom = page.getByRole('textbox', { name: 'Your own answer' });
  if (!(await custom.isVisible())) await question.click();
  const stable = page.getByRole('radio', { name: 'Stable' });
  await expect(stable).not.toBeChecked();
  await stable.check();
  await custom.fill('Callback build');
  await expect(stable).not.toBeChecked();
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await page.getByRole('checkbox', { name: 'Docs' }).check();
  await page.getByRole('checkbox', { name: 'Tests' }).check();
  await custom.fill('Plus release notes');

  await approval.click();
  await expect(custom).toBeHidden();
  await expect(page.getByRole('button', { name: 'Allow once' })).toBeVisible();
  await question.click();
  await expect(custom).toHaveValue('Plus release notes');
  await expect(page.getByRole('checkbox', { name: 'Tests' })).toBeChecked();
  await question.click();
  await expect(custom).toBeHidden();
  await question.click();
  await expect(page.getByRole('checkbox', { name: 'Docs' })).toBeChecked();

  await next.click();
  const submit = page.getByRole('button', { name: 'Submit answers' });
  await expect(submit).toBeDisabled();
  await page.getByRole('button', { name: 'Skip this question' }).click();
  await submit.click();
  await expect(question).toBeHidden();
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(approval).toBeHidden();
  const tool = page.getByText('ask user question', { exact: true });
  const execution = page.locator('.execution-group').filter({ has: tool });
  const steps = execution.locator('.process-group').filter({ has: tool });
  await execution.locator(':scope > summary').click();
  await steps.locator(':scope > summary').click();
  await tool.click();
  await expect(page.getByText('Callback build', { exact: true })).toBeVisible();
  await expect(page.getByText('Skipped', { exact: true })).toBeVisible();
});
