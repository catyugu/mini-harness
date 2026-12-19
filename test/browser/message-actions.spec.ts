import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readProviderConfiguration, writeProviderConfiguration } from '../support/mock-provider.ts';
import {
  browserTest as test,
  chooseModel,
  firstAnswerTimeout,
  openApp,
  patchSettings,
} from '../support/browser.ts';
import { expectPresent } from '../support/required.ts';

const picture = resolve('packages/app/web-app/public/icon-192.png');

function addVisionModel({ home }: { home: string }) {
  const config = readProviderConfiguration(home);
  const models = config.models;
  models.push({ ...models[0]!, id: 'vision-model', input: ['text', 'image'] });
  writeProviderConfiguration(home, config);
}

test('editing and forking preserve unbound attachments and preview ownership', async ({ page, launch }) => {
  const { host, mock } = await launch({
    prepare: addVisionModel,
    reply: ({ messages }) =>
      'Response: ' +
      messages
        .filter(({ role }) => role === 'user')
        .at(-1)
        ?.content.split('\n\n')[0],
  });
  await page.clock.install();
  async function enablePreview(enabled: boolean) {
    await patchSettings(host, [{ id: 'file-preview', disabled: !enabled }]);
  }
  const created = await page.request.post(host.url + '/api/sessions', {
    headers: { Authorization: 'Bearer ' + host.token },
    data: { workspaceId: null },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await openApp(page, host);
  await expect(page.locator('#session-' + id)).toHaveAttribute('aria-current', 'page');
  await chooseModel(page, 'vision-model');
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const user = page.locator('[data-message-row=user]');
  const assistant = page.locator('[data-message-role=assistant]');
  const thumbnail = user.getByRole('button', { name: 'Preview icon-192.png' });
  await page
    .locator('#composer input[type=file]')
    .setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Preview this note') });
  const notePreview = page.getByRole('dialog', { name: 'note.txt' });
  await page.getByRole('button', { name: 'Preview note.txt' }).click();
  await expect(notePreview.getByText('Preview this note')).toBeVisible();
  await page.keyboard.press('Escape');
  const removeNote = page.getByRole('button', { name: 'Remove note.txt' });
  await removeNote.click();
  await expect(removeNote).toHaveCount(0);
  await page
    .locator('#composer input[type=file]')
    .setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement note') });
  await page.getByRole('button', { name: 'Preview note.txt' }).click();
  await expect(notePreview.getByText('Replacement note', { exact: true })).toBeVisible();
  await expect(notePreview).not.toContainText('Preview this note');
  await page.keyboard.press('Escape');
  await enablePreview(false);
  await expect(page.getByRole('button', { name: 'Preview note.txt' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove note.txt' })).toBeVisible();
  await enablePreview(true);
  await page.getByRole('button', { name: 'Preview note.txt' }).click();
  await expect(notePreview.getByText('Replacement note', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await prompt.fill('Original prompt');
  await page.locator('#composer input[type=file]').setInputFiles(picture);
  await send.click();
  await expect(assistant).toHaveText('Response: Original prompt', firstAnswerTimeout);
  await page.locator('[data-message-row=user]').getByRole('button', { name: 'Preview note.txt' }).click();
  await expect(notePreview.getByText('Replacement note', { exact: true })).toBeVisible();
  await enablePreview(false);
  await expect(notePreview).toHaveCount(0);
  await expect(
    page.locator('[data-message-row=user]').getByRole('button', { name: 'Preview note.txt' }),
  ).toHaveCount(0);
  await enablePreview(true);
  await page.locator('[data-message-row=user]').getByRole('button', { name: 'Preview note.txt' }).click();
  await expect(notePreview.getByText('Replacement note', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const actions = page.locator('[data-message-row=assistant]');
  const copy = actions.getByRole('button', { name: 'Copy message', exact: true });
  const originalIcon = expectPresent(await copy.locator('svg path').getAttribute('d'), 'Copy icon');
  const tooltip = page.getByRole('tooltip');
  await copy.hover();
  await expect(tooltip).toHaveText('Copy message');
  await expect(tooltip).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await copy.click();
  const copied = actions.getByRole('button', { name: 'Copied', exact: true });
  await expect(copied).toHaveAccessibleName('Copied');
  await expect(copied).toBeDisabled();
  await expect(tooltip).toHaveCount(0);
  await expect(copied.locator('svg path')).not.toHaveAttribute('d', originalIcon);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Response: Original prompt');
  await page.clock.fastForward(999);
  await expect(copied).toHaveAccessibleName('Copied');
  await expect(copied).toBeDisabled();
  await page.clock.fastForward(1);
  await expect(copy.locator('svg path')).toHaveAttribute('d', originalIcon);
  await expect(copy).toBeEnabled();
  await page.clock.resume();
  await page.evaluate(() =>
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new Error('Clipboard rejected')),
    }),
  );
  await copy.click();
  const failed = actions.getByRole('button', { name: 'Copy unavailable' });
  await expect(failed.locator('svg path')).toHaveAttribute('d', originalIcon);
  await page.mouse.move(0, 0);
  await failed.hover();
  await expect(tooltip).toHaveText('Copy unavailable');
  await expect(tooltip).toBeVisible();
  await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, 'writeText'));

  await expect(thumbnail.locator('img')).toHaveJSProperty('naturalWidth', 192);
  await thumbnail.click();
  const preview = page.getByRole('dialog', { name: 'icon-192.png' });
  await expect(preview.getByRole('img', { name: 'icon-192.png' })).toHaveJSProperty('naturalWidth', 192);
  await expect(preview.getByRole('button', { name: 'Close preview' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(preview.getByRole('button', { name: 'Actual size' })).toBeFocused();
  const download = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download file' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('icon-192.png');
  expect(readFileSync(await saved.path()).equals(readFileSync(picture))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(thumbnail).toBeFocused();

  const edit = user.getByRole('button', { name: 'Edit message' });
  const remove = page.getByRole('button', { name: 'Remove icon-192.png' });
  await edit.click();
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveText('Original prompt');
  await expect(remove).toBeVisible();
  await prompt.fill('Revised prompt');
  await send.click();
  await expect(assistant).toHaveText('Response: Revised prompt');
  await expect(thumbnail.locator('img')).toHaveJSProperty('naturalWidth', 192);
  expect(JSON.stringify(mock.requests.at(-1))).toContain('image_url');

  await expect(user.getByRole('button', { name: 'Fork conversation here' })).toHaveCount(0);
  const forked = Promise.withResolvers<void>();
  const forkReceipt = Promise.withResolvers<void>();
  const forkRoute = '**/api/sessions/*/fork';
  await page.route(forkRoute, async (route) => {
    const response = await route.fetch();
    forked.resolve();
    await forkReceipt.promise;
    await route.fulfill({ response });
  });
  const forkResponse = page.waitForResponse((response) => response.url().endsWith('/fork'));
  try {
    await page
      .locator('[data-message-row=assistant]')
      .getByRole('button', { name: 'Fork conversation here' })
      .click();
    await forked.promise;
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(assistant).toHaveCount(0);
    await prompt.fill('Independent fork draft');
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(prompt).toHaveText('Independent fork draft');
  } finally {
    forkReceipt.resolve();
  }
  const fork = await (await forkResponse).json();
  await page.unroute(forkRoute);
  expect(fork.ownerId).toBeNull();
  await expect(prompt).toHaveText('Independent fork draft');
  await expect(page.locator('#session-' + fork.id)).not.toHaveAttribute('aria-current', 'page');
  await page.locator('#session-' + fork.id).click();
  await expect(page.locator('#session-' + fork.id)).toHaveAttribute('aria-current', 'page');
  await expect(assistant).toHaveText('Response: Revised prompt');
  await expect(thumbnail.locator('img')).toHaveJSProperty('naturalWidth', 192);

  await edit.click();
  await remove.click();
  await prompt.fill('Removed picture');
  await send.click();
  await expect(assistant).toHaveText('Response: Removed picture');
  await expect(thumbnail).toHaveCount(0);
  expect(JSON.stringify(mock.requests.at(-1))).not.toContain('image_url');
});

test('a rejected image draft stays with its conversation and can be sent again', async ({ page, launch }) => {
  const { host, mock } = await launch({ prepare: addVisionModel });
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await prompt.fill('Original conversation');
  await send.click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');

  await prompt.fill('Read the picture');
  await page.locator('#composer input[type=file]').setInputFiles(picture);
  const attachment = page.getByRole('button', { name: 'Remove icon-192.png' });
  await expect(attachment).toBeVisible();
  await send.click();
  await expect(page.getByRole('status').filter({ hasText: 'does not support image input' })).toBeVisible();
  expect(mock.requests).toHaveLength(1);
  await chooseModel(page, 'vision-model');

  let rejectSubmission = () => {};
  const held = new Promise<void>((resolve) => {
    rejectSubmission = resolve;
  });
  const runs = '**/api/sessions/*/runs';
  await page.route(runs, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await held;
    await route.fulfill({ status: 400, json: { error: 'Submission rejected' } });
  });
  const submitted = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/runs'),
  );
  const rejected = page.waitForResponse(
    (response) => response.status() === 400 && response.url().endsWith('/runs'),
  );
  try {
    await send.click();
    await submitted;
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await prompt.fill('Independent draft');
  } finally {
    rejectSubmission();
  }
  await (await rejected).finished();
  await page.unroute(runs);
  const error = page.getByRole('status').filter({ hasText: 'Submission rejected' });
  await expect(error).toBeHidden();
  await expect(prompt).toHaveText('Independent draft');
  await page.getByRole('button', { name: 'Original conversation', exact: true }).click();
  await expect(error).toBeVisible();
  await expect(prompt).toHaveText('Read the picture');
  await expect(attachment).toBeVisible();
  const accepted = Promise.withResolvers<{ status: number; messageId: string }>();
  const loseReceipt = Promise.withResolvers<void>();
  const dropped = Promise.withResolvers<void>();
  const released = page.waitForEvent('requestfailed', (request) =>
    /\/api\/sessions\/[^/]+\/events\?/.test(request.url()),
  );
  await page.route(runs, async (route) => {
    const response = await route.fetch();
    accepted.resolve({ status: response.status(), messageId: route.request().postDataJSON().messageId });
    await loseReceipt.promise;
    await route.abort('connectionreset');
    dropped.resolve();
  });
  let messageId: string;
  try {
    await send.click();
    const receipt = await accepted.promise;
    expect(receipt.status).toBe(202);
    messageId = receipt.messageId;
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  } finally {
    loseReceipt.resolve();
  }
  await dropped.promise;
  await released;
  await page.unroute(runs);
  await expect(prompt).toHaveText('Independent draft');
  await page.getByRole('button', { name: 'Original conversation', exact: true }).click();
  await expect(prompt).toHaveText('Read the picture');
  await expect(attachment).toBeVisible();
  const retried = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/runs'),
  );
  await send.click();
  expect((await retried).postDataJSON().messageId).toBe(messageId);
  await expect
    .poll(() =>
      prompt.evaluate((node) => {
        const content = node.cloneNode(true) as HTMLElement;
        content.querySelectorAll('.cm-placeholder').forEach((placeholder) => placeholder.remove());
        return content.textContent;
      }),
    )
    .toBe('');
  await expect(page.locator('[data-message-role=assistant]')).toHaveCount(2);
  await expect(
    page.locator('[data-message-row=user]').getByRole('img', { name: 'icon-192.png' }),
  ).toBeVisible();
  expect(mock.requests).toHaveLength(2);
  expect(mock.requests.at(-1)?.model).toBe('vision-model');
  expect(JSON.stringify(mock.requests.at(-1))).toContain('image_url');
});
