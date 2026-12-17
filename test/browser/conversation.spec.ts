import { draftSizes } from '../support/uploads.ts';
import { expect, type Request } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { readProviderConfiguration, writeProviderConfiguration } from '../support/mock-provider.ts';
import {
  browserTest as test,
  modelSearch,
  suggestions,
  modelButton,
  chooseModel,
  firstAnswerTimeout,
  expectInViewport,
  openApp,
  patchSettings,
  settingsSection,
} from '../support/browser.ts';

test('workspace references and uploaded files preserve draft identity and preview ownership', async ({
  page,
  launch,
}, testInfo) => {
  const video = readFileSync(new URL('../fixtures/preview.webm', import.meta.url));
  const { host, mock, paths } = await launch({
    prepare(paths) {
      const workspace = join(paths.home, 'default-workspace');
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, 'notes.md'), '# Notes\nTask details');
      writeFileSync(join(workspace, 'clip.webm'), video);
      for (const [name, description] of [
        ['review', 'Review the work ' + 'carefully '.repeat(30).trim()],
        ['very-long-skill-name-for-checking-single-line-command-truncation', 'Long name'],
        ['file', 'Conflicting skill'],
      ] as const) {
        const skill = join(paths.home, 'skills', name);
        mkdirSync(skill, { recursive: true });
        writeFileSync(
          join(skill, 'SKILL.md'),
          `---\nname: ${name}\ndescription: ${description}\n---\n\nReview carefully.`,
        );
      }
    },
  });
  await page.setViewportSize({ width: 1440, height: 760 });
  await openApp(page, host);
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.mouse.move(0, 0);
  await draft.fill('/');
  const palette = suggestions(page);
  const review = palette.getByRole('group', { name: 'Skill', exact: true }).getByRole('option', {
    name: /Review the work/,
  });
  await expect(review.locator('strong')).toHaveText('review');
  const conflict = palette.getByRole('option', { name: /Conflicting skill/ });
  await expect(conflict.locator('strong')).toHaveText('/skill:file');
  const ids = await palette.getByRole('option').evaluateAll((rows) => rows.map((row) => row.id));
  const target = ids.indexOf((await review.getAttribute('id'))!);
  await expect(draft).toHaveAttribute('aria-activedescendant', ids[0]!);
  for (let index = 1; index <= target; index++) {
    await draft.press('ArrowDown');
    await expect(draft).toHaveAttribute('aria-activedescendant', ids[index]!);
  }
  await expect(review.locator('svg')).toHaveCount(0);
  for (const [width, colorScheme] of [
    [1440, 'light'],
    [390, 'dark'],
  ] as const) {
    await page.setViewportSize({ width, height: 760 });
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
    await expectInViewport(palette, { width, height: 760 });
    await expect(review).toHaveAttribute('aria-selected', 'true');
    expect(
      await palette.evaluate((node) => {
        const color = getComputedStyle(node).backgroundColor;
        return (
          color !== 'rgba(0, 0, 0, 0)' && color === getComputedStyle(node.closest('form')!).backgroundColor
        );
      }),
    ).toBe(true);
  }
  await expect(review.locator('small')).toHaveCSS('white-space', 'nowrap');
  const longLabel = palette.getByRole('option', { name: /Long name/ }).locator('strong');
  await expect(longLabel).toHaveCSS('text-overflow', 'ellipsis');
  await draft.press('Tab');
  await expect(draft).toHaveText('/skill:review');
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.emulateMedia({ colorScheme: 'light' });
  await draft.fill('/rev');
  await review.click();
  await draft.press('End');
  await draft.press('Space');
  await draft.press('@');
  await suggestions(page).getByRole('option', { name: 'notes.md', exact: true }).click();
  await draft.getByRole('button', { name: 'notes.md', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close workspace panel' }).click();

  const uploadRequests: string[] = [];
  page.context().on('request', (request: Request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.startsWith('/api/attachment-drafts/'))
      uploadRequests.push(request.url());
  });
  const activeWorkers = new Set<unknown>();
  let workersStarted = 0;
  page.on('worker', (worker) => {
    workersStarted++;
    activeWorkers.add(worker);
    worker.once('close', () => activeWorkers.delete(worker));
  });
  await draft.fill('Read this /skill:review @"notes.md" /file');
  const chooser = page.waitForEvent('filechooser');
  await draft.press('Enter');
  const archive = Buffer.from([0x50, 0x4b, 3, 4, 0, 0xff]);
  await (
    await chooser
  ).setFiles([
    { name: 'notes.md', mimeType: 'text/plain', buffer: Buffer.from('ATTACHED TASK') },
    { name: 'upload.zip', mimeType: 'application/zip', buffer: archive },
  ]);
  await expect.poll(() => uploadRequests.length).toBe(2);
  await expect.poll(() => activeWorkers.size).toBe(0);
  expect(workersStarted).toBe(2);
  const auth = { headers: { Authorization: 'Bearer ' + host.token } };
  const sessions = async () => (await page.request.get(host.url + '/api/sessions', auth)).json();
  expect(await sessions()).toHaveLength(0);
  expect(mock.requests).toHaveLength(0);
  const firstDraft = new URL(uploadRequests[0]!).pathname.split('/')[3];
  const accepted = Promise.withResolvers<string>();
  const create = '**/api/conversations';
  await page.route(create, async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    const input = route.request().postDataJSON();
    const reused = await route.fetch({ postData: { ...input, messageId: input.messageId + '-other' } });
    expect(reused.status(), 'a second create cannot use the still-open draft').toBe(409);
    accepted.resolve(input.messageId);
    await route.abort('connectionreset');
  });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click();
  const originalId = await accepted.promise;
  await expect(page.getByRole('status').filter({ hasText: /Failed to fetch/ })).toBeVisible();
  await page.unroute(create);
  const retried = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/conversations'),
  );
  await send.click();
  expect((await retried).postDataJSON().messageId).toBe(originalId);
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  await expect(page.getByRole('button', { name: 'Preview notes.md' })).toBeVisible();
  expect(await sessions()).toHaveLength(1);
  expect(mock.requests).toHaveLength(1);
  expect(uploadRequests).toHaveLength(2);
  expect(JSON.stringify(mock.requests[0])).toContain('Review carefully.');
  expect(JSON.stringify(mock.requests[0])).toContain('notes.md');
  expect(JSON.stringify(mock.requests[0])).not.toContain('Task details');

  await draft.fill('Keep this draft');
  await page.getByLabel('New conversation', { exact: true }).click();
  await expect(draft.locator('.cm-placeholder')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Conversation tree' })
    .getByRole('button', { name: /^Read this \/skill:review/ })
    .click();
  await expect(draft).toHaveText('Keep this draft');
  const downloadArchive = async (name: string) => {
    await page.getByRole('button', { name: 'Preview ' + name }).click();
    const preview = panel.getByRole('tabpanel', { name, exact: true });
    await expect(preview.getByText('Preview unavailable for this file.')).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Copy file' })).toBeHidden();
    const download = page.waitForEvent('download');
    await preview.getByRole('button', { name: 'Download file' }).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe(name);
    expect(readFileSync(await saved.path())).toEqual(archive);
  };
  await patchSettings(host, [{ id: 'attachment-input', disabled: true }]);
  await expect(page.getByRole('button', { name: 'Attach files' })).toHaveCount(0);
  await downloadArchive('upload.zip');
  await page.getByRole('button', { name: 'Preview notes.md' }).click();
  await expect(
    panel.getByRole('tabpanel', { name: 'notes.md' }).filter({ hasText: 'ATTACHED TASK' }),
  ).toBeVisible();
  await patchSettings(host, [{ id: 'attachment-input', disabled: false }]);
  const memoryPicker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach files' }).click();
  await (
    await memoryPicker
  ).setFiles({
    name: 'draft.zip',
    mimeType: 'application/zip',
    buffer: archive,
  });
  await downloadArchive('draft.zip');
  await expect.poll(() => uploadRequests.length).toBe(3);
  expect(new URL(uploadRequests[2]!).pathname.split('/')[3]).not.toBe(firstDraft);
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'draft.zip' })).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: 'notes.md', selected: true })).toBeVisible();
  await expect(
    panel.getByRole('tabpanel', { name: 'notes.md' }).filter({ hasText: 'ATTACHED TASK' }),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Close workspace panel' }).click();
  await page.getByLabel('New conversation', { exact: true }).click();
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator('#composer input[type=file]').setInputFiles({
    name: 'upload.webm',
    mimeType: 'video/webm',
    buffer: video,
  });
  const card = page.getByRole('button', { name: 'Preview upload.webm' });
  await card.click();
  const media = page.getByRole('dialog', { name: 'upload.webm' });
  const playback = media.locator('video[controls]');
  await expect(playback).toBeVisible();
  await expect.poll(() => playback.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThan(1);
  const download = page.waitForEvent('download');
  await media.getByRole('button', { name: 'Download file' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('upload.webm');
  expect(readFileSync(await saved.path()).equals(video)).toBe(true);
  await media.getByRole('button', { name: 'Close preview' }).click();
  await expect(card).toBeFocused();

  // Changing the toolbar contributions must not detach an in-flight file chooser.
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach files' }).click();
  const videoChooser = await choosing;
  await patchSettings(host, [
    { id: 'approval', disabled: true },
    { id: 'inspect', disabled: true },
  ]);
  await expect(page.getByRole('button', { name: /^Approval:/ })).toHaveCount(0);
  const secondName = 'second-video-with-a-long-name-for-the-upload-card.webm';
  await videoChooser.setFiles({ name: secondName, mimeType: 'video/webm', buffer: video });
  const secondCard = page.getByRole('button', { name: 'Preview ' + secondName });
  await expect(secondCard).toBeVisible();
  await expect(card).toBeVisible();
  const slowPayload = Buffer.alloc(1024 * 1024, 0x6b);
  const firstChunk = slowPayload.subarray(0, 128 * 1024);
  const heldNames = new Set(['cancel.bin', 'remove.bin']);
  const stagedSizes = () => draftSizes(paths.home);
  const upstream = new Set<ReturnType<typeof httpRequest>>();
  const uploads = '**/api/attachment-drafts/**';
  await page.context().route(uploads, async (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.continue();
    const headers = await request.allHeaders();
    const metadata = JSON.parse(decodeURIComponent(headers['x-mini-harness-upload']!));
    if (!heldNames.delete(metadata.name)) return route.continue();
    const outgoing = httpRequest(request.url(), { method: 'PUT', headers });
    const closed = new Promise<void>((resolve) => outgoing.once('close', resolve));
    outgoing.on('error', () => {}); // Cancellation closes the upstream socket.
    outgoing.on('response', (response) => response.resume());
    upstream.add(outgoing);
    outgoing.write(firstChunk);
    await closed;
    upstream.delete(outgoing);
    await route.abort('aborted').catch(() => {});
  });
  try {
    for (const operation of ['cancel', 'remove']) {
      const name = operation + '.bin';
      await page.locator('#composer input[type=file]').setInputFiles({
        name,
        mimeType: 'application/octet-stream',
        buffer: slowPayload,
      });
      await expect.poll(stagedSizes).toContain(firstChunk.length);
      await expect(page.getByRole('progressbar', { name: 'Upload progress for ' + name })).toBeVisible();
      if (operation === 'cancel') {
        await page.getByRole('button', { name: 'Cancel upload of ' + name }).click();
        await expect(page.getByRole('button', { name: 'Retry upload of ' + name })).toBeVisible();
        await expect.poll(stagedSizes).not.toContain(firstChunk.length);
        await page.getByRole('button', { name: 'Retry upload of ' + name }).click();
        await expect.poll(stagedSizes).toContain(slowPayload.length);
      }
      await page.getByRole('button', { name: 'Remove ' + name }).click();
      await expect(page.getByRole('button', { name: 'Remove ' + name })).toHaveCount(0);
      await expect.poll(stagedSizes).not.toContain(firstChunk.length);
      await expect.poll(stagedSizes).not.toContain(slowPayload.length);
      await expect(card).toBeVisible();
      await expect.poll(() => activeWorkers.size).toBe(0);
    }
  } finally {
    for (const request of upstream) request.destroy();
    await page.context().unroute(uploads);
  }
  await expect(send).toBeEnabled();
  await expect(page.getByText('Uploaded', { exact: true })).toHaveCount(0);
  const removeSecond = page.getByRole('button', { name: 'Remove ' + secondName });
  await expect(removeSecond).toHaveAttribute('title', 'Remove ' + secondName);
  for (const [width, colorScheme] of [
    [1440, 'light'],
    [390, 'dark'],
  ] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.emulateMedia({ colorScheme });
    await expect(card).toBeInViewport({ ratio: 0.99 });
    await expect(secondCard).toBeInViewport({ ratio: 0.99 });
    const [bubble, remove, filename] = await Promise.all([
      secondCard.boundingBox(),
      removeSecond.boundingBox(),
      secondCard.getByText(secondName, { exact: true }).boundingBox(),
    ]);
    if (!bubble || !remove || !filename) throw new Error('File bubble controls are not visible');
    expect(remove.x).toBeGreaterThanOrEqual(filename.x + filename.width);
    expect(remove.x + remove.width).toBeLessThan(bubble.x + bubble.width);
    expect(remove.y - bubble.y).toBeGreaterThanOrEqual(0);
    expect(remove.y - bubble.y).toBeLessThan(8);
    expect(remove.width).toBeGreaterThanOrEqual(24);
  }
  await page.screenshot({ path: testInfo.outputPath('uploads-enabled.png') });

  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Watch @"clip.webm"');
  const reference = page.locator('#prompt').getByRole('button', { name: 'clip.webm', exact: true });
  await reference.click();
  const mobilePanel = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(mobilePanel.locator('video[controls]')).toBeVisible();
  await expect(page.locator('[data-media-preview]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await patchSettings(host, [{ id: 'attachment-input', disabled: true }]);
  await expect(page.getByRole('button', { name: 'Attach files' })).toHaveCount(0);
  await expect(page.locator('#composer input[type=file]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('uploads-disabled.png') });
  const before = uploadRequests.length;
  await draft.fill('Check ');
  await draft.press('@');
  await suggestions(page).getByRole('option', { name: 'notes.md', exact: true }).click();
  await send.click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  expect(mock.requests).toHaveLength(2);
  expect(JSON.stringify(mock.requests.at(-1))).toContain('notes.md');
  expect(JSON.stringify(mock.requests.at(-1))).not.toContain('Task details');
  expect(uploadRequests).toHaveLength(before);
  await page.getByRole('button', { name: 'Edit message' }).click();
  await expect(draft.getByRole('button', { name: 'notes.md', exact: true })).toBeVisible();
  await send.click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  await expect.poll(() => mock.requests.length).toBe(3);
  expect(uploadRequests).toHaveLength(before);
  await patchSettings(host, [{ id: 'attachment-input', disabled: false }]);
  await expect(page.getByRole('button', { name: 'Attach files' })).toHaveCount(1);
  const add = async () => {
    const put = page
      .context()
      .waitForEvent(
        'request',
        (request) =>
          request.method() === 'PUT' && new URL(request.url()).pathname.startsWith('/api/attachment-drafts/'),
      );
    await page.locator('#composer input[type=file]').setInputFiles({
      name: 'discard.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Discard this draft'),
    });
    return new URL((await put).url()).pathname.split('/')[3];
  };
  const oldDraft = await add();
  await draft.fill('/discard');
  await draft.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove discard.txt' })).toHaveCount(0);
  await expect.poll(stagedSizes).toEqual([]);
  expect(await add()).not.toBe(oldDraft);
  await draft.fill('Keep @"notes.md"');
  const workspaceReference = draft.getByRole('button', { name: 'notes.md', exact: true });
  await expect(workspaceReference).toBeVisible();
  await page.getByRole('button', { name: 'Remove discard.txt' }).click();
  await expect(workspaceReference).toBeVisible();
  await expect.poll(stagedSizes).toEqual([]);

  for (const source of ['drop', 'paste']) {
    await page.locator('#composer').evaluate((form, input) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([input + ' contents'], input + '.txt', { type: 'text/plain' }));
      form.dispatchEvent(
        input === 'drop'
          ? new DragEvent(input, { bubbles: true, cancelable: true, dataTransfer: transfer })
          : new ClipboardEvent(input, { bubbles: true, cancelable: true, clipboardData: transfer }),
      );
    }, source);
    await expect(page.getByRole('button', { name: 'Remove ' + source + '.txt' })).toBeVisible();
  }
  await expect.poll(stagedSizes).toHaveLength(2);
  const requestsBeforeReferenceEdit = uploadRequests.length;
  await draft.fill('Keep the uploads without a reference');
  await expect(workspaceReference).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove drop.txt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove paste.txt' })).toBeVisible();
  expect(uploadRequests).toHaveLength(requestsBeforeReferenceEdit);
  await draft.fill('/discard');
  await draft.press('Enter');
  await expect.poll(stagedSizes).toEqual([]);
});

test('the model picker filters providers and restores an accepted choice after reload', async ({
  page,
  launch,
}) => {
  const secondaryName = 'Secondary Model with extended context and reasoning preview';
  const { host, mock } = await launch({
    prepare(paths) {
      const models = readProviderConfiguration(paths.home);
      const first = models.models[0]!;
      models.models.push({
        ...first,
        id: 'second-model',
        name: 'Second Model',
        thinkingLevels: { high: 'high' },
      });
      writeProviderConfiguration(paths.home, {
        ...models,
        id: 'alt-catalog',
        name: 'Secondary Provider',
        models: [{ ...first, name: secondaryName, thinkingLevels: {} }],
      });
      writeProviderConfiguration(paths.home, {
        id: 'unconfigured-fixture',
        name: 'Unconfigured fixture',
        baseUrl: models.baseUrl,
        api: 'openai-completions',
        models: [{ ...first, id: 'private-only', name: 'Private Only' }],
      });
      writeProviderConfiguration(paths.home, models);
    },
  });
  await patchSettings(host, [{ id: 'recent-model', config: { model: null } }]);
  await openApp(page, host);
  await expect(modelButton(page)).toHaveAccessibleName('Choose model');
  const draft = page.getByRole('textbox', { name: 'Message' });
  await draft.fill('New model conversation');
  await draft.press('Enter');
  await expect(page.locator('#submissionError')).toContainText('Configure a model before sending a message');
  await patchSettings(host, [
    { id: 'recent-model', config: { model: { provider: 'local-mock', id: 'mock-model' } } },
  ]);
  await expect(modelButton(page)).toHaveAccessibleName('Model: Mock Model');
  await patchSettings(host, [
    { id: 'recent-model', config: { model: { provider: 'local-mock', id: 'second-model' } } },
  ]);
  await expect(modelButton(page)).toHaveAccessibleName('Model: Second Model');
  await expect(draft).toHaveText('New model conversation');
  await draft.press('Enter');
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response', firstAnswerTimeout);
  expect(mock.requests.at(-1)?.model).toBe('second-model');

  await page.getByLabel('New conversation', { exact: true }).click();
  await expect(modelButton(page)).toHaveAccessibleName('Model: Second Model');
  await chooseModel(page, 'local-mock second-model');
  const updated = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/models' && response.ok(),
  );
  await patchSettings(host, [
    { id: 'recent-model', config: { model: { provider: 'local-mock', id: 'mock-model' } } },
  ]);
  await updated;
  await expect(modelButton(page)).toHaveAccessibleName('Model: Second Model');
  await modelButton(page).click();
  const rootMenu = page.getByRole('menu', { name: 'Choose model', exact: true });
  await rootMenu.locator('[data-model-root]').click();
  const models = page.getByRole('menu', { name: 'Configured models', exact: true });
  const search = modelSearch(page);
  await expect(search).toBeFocused();
  await expect(models.getByRole('menuitemradio')).toHaveCount(3);
  await expect(models.getByRole('menuitemradio', { checked: true })).toContainText('Second Model');
  await expect(models).toHaveCSS('width', '320px');
  await search.fill('MOCK-MODEL');
  await expect(models.getByRole('menuitemradio')).toHaveCount(2);
  await search.fill('ALT-CATALOG');
  await expect(models.getByRole('menuitemradio')).toHaveCount(1);
  await expect(models.getByRole('menuitemradio')).toContainText('Secondary Model');
  await search.fill('SECONDARY PROVIDER');
  await expect(models.getByRole('menuitemradio')).toHaveCount(1);
  await search.press('Enter');
  await expect(modelButton(page)).toHaveAccessibleName('Model: ' + secondaryName);
  const mobile = { width: 320, height: 568 };
  await page.setViewportSize(mobile);
  await expectInViewport(modelButton(page), mobile);
  await modelButton(page).click();
  await expectInViewport(rootMenu, mobile);
  await expect(rootMenu.getByRole('menuitem', { name: /^Thinking level/ })).toHaveCount(0);
  await rootMenu.locator('[data-model-root]').click();
  await expectInViewport(models, mobile);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(search).toHaveValue('');
  await expect(models.getByRole('menuitemradio', { name: /^Secondary Model/ })).toBeChecked();
  await expect(models.getByRole('menuitemradio', { name: /^Mock Model/ })).not.toBeChecked();
  await search.fill('private-only');
  await expect(page.getByText('No matching models.')).toBeVisible();
  await search.fill('');
  await expect(models.getByRole('menuitemradio')).toHaveCount(3);
  await search.press('Escape');
  await expect(rootMenu).toBeVisible();
  await expect(rootMenu.locator('[data-model-root]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rootMenu).toHaveCount(0);
  await expect(modelButton(page)).toBeFocused();
  await chooseModel(page, 'local-mock second-model');
  await expect(modelButton(page)).toHaveAccessibleName('Model: Second Model');
  await expect(modelButton(page).getByText('Default', { exact: true })).toBeVisible();
  const modelBounds = await modelButton(page).boundingBox();
  const sendBounds = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox();
  expect(sendBounds!.x - modelBounds!.x - modelBounds!.width).toBeLessThan(16);
  await modelButton(page).click();
  await rootMenu.getByRole('menuitem', { name: /^Thinking level/ }).click();
  const levels = page.getByRole('menu', { name: 'Thinking level', exact: true });
  await expect(levels).toBeVisible();
  await expect(levels.getByRole('menuitemradio')).toHaveCount(2);
  await expect(levels.getByRole('menuitemradio', { name: 'Default', exact: true })).toBeChecked();
  await levels.getByRole('menuitemradio', { name: 'High', exact: true }).click();
  await expect(modelButton(page).getByText('High', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message' }).fill('New model conversation');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response', firstAnswerTimeout);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  expect(mock.requests.at(-1)?.model).toBe('second-model');
  await expect(modelButton(page).getByText('High', { exact: true })).toBeVisible();
  await page.reload();
  await expect(modelButton(page)).toHaveAccessibleName('Model: Second Model');
  await expect(modelButton(page).getByText('High', { exact: true })).toBeVisible();
  await patchSettings(host, [{ id: 'locale', config: { preference: 'zh' } }]);
  const translatedModel = page.getByRole('button', { name: '模型：Second Model', exact: true });
  await expect(translatedModel.getByText('High', { exact: true })).toBeVisible();
  await translatedModel.click();
  await page.getByRole('menuitem', { name: /^思考强度/ }).click();
  const translatedLevels = page.getByRole('menu', { name: '思考强度', exact: true });
  await expect(translatedLevels.getByRole('menuitemradio', { name: 'Default', exact: true })).toBeVisible();
  await expect(translatedLevels.getByRole('menuitemradio', { name: 'High', exact: true })).toBeChecked();
});

test('unavailable conversation permissions do not appear as Normal', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Permission test');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  const headers = { Authorization: 'Bearer ' + host.token };
  const id = await page.evaluate(() => sessionStorage.getItem('mini-harness-active'));
  const permission = host.url + '/api/sessions/' + id + '/permissions';
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toHaveText('');
  const approval = page.getByRole('listbox', { name: 'Approval' });
  await page.getByRole('button', { name: 'Approval: Ask when needed' }).click();
  await approval.getByRole('option', { name: 'Full trust' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('button', { name: 'Approval: Full trust' })).toBeEnabled();
  await page.getByRole('button', { name: 'Approval: Full trust' }).click();
  await approval.getByRole('option', { name: 'Ask when needed' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await patchSettings(host, [{ id: 'approval', disabled: true }]);
  await expect(page.getByRole('button', { name: /^Approval:/ })).toHaveCount(0);
  await patchSettings(host, [{ id: 'approval', disabled: false }]);
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Built-in plugins').click();
  const terminal = page.getByRole('switch', { name: 'Terminal', exact: true });
  await expect(page.getByRole('switch', { name: 'Approval', exact: true })).toHaveCount(0);
  await terminal.click();
  await expect(terminal).not.toBeChecked();
  await terminal.click();
  await expect(terminal).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();
  const configured = await page.request.patch(permission, { headers, data: { mode: 'readOnly' } });
  expect(configured.ok()).toBe(true);
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(permission, async (route) => {
    await promise;
    await route.continue();
  });
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Tool access: Unavailable' })).toBeDisabled();
  } finally {
    resolve();
  }
  await expect(page.getByRole('button', { name: 'Tool access: Read-only' })).toBeEnabled();
  const access = page.getByRole('button', { name: 'Tool access: Read-only' });
  await expect(access).toHaveText('');
  await access.focus();
  await page.keyboard.press('ArrowDown');
  const accessOptions = page.getByRole('listbox', { name: 'Tool access' });
  await expect(accessOptions.getByRole('option', { name: /Read-only/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('ArrowUp');
  await expect(accessOptions.getByRole('option', { name: /Normal/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(accessOptions).toBeHidden();
  await expect(access).toBeFocused();
  await page.unroute(permission);
  await page.route(permission, (route) =>
    route.fulfill({ status: 503, json: { error: 'Permission read failed' } }),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: 'Tool access: Unavailable' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Tool access: Normal' })).toHaveCount(0);
  await page.unroute(permission);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await page.getByRole('button', { name: 'Terminal settings', exact: true }).click();
  const interpreter = page.getByRole('combobox', { name: 'Default interpreter', exact: true });
  await expect(interpreter).toHaveValue(process.platform === 'win32' ? 'cmd' : 'sh');
  await expect(interpreter.getByRole('option', { name: 'Platform default' })).toHaveCount(0);
  const defaultMode = page.getByRole('combobox', { name: 'Default approval mode', exact: true });
  await expect(defaultMode).toHaveValue('standard');
  await defaultMode.selectOption('automatic');
  await expect(defaultMode).toHaveValue('automatic');
  const timeout = page.getByRole('spinbutton', { name: 'Command timeout (ms)' });
  const inherited = await timeout.inputValue();
  await timeout.fill('45678');
  async function submit(label: string, method: string) {
    const writes = ['terminal', 'approval'].map((plugin) =>
      page.waitForResponse(
        (response) =>
          response.request().method() === method &&
          new URL(response.url()).pathname === '/api/settings/plugins/' + plugin,
      ),
    );
    await page.getByRole('button', { name: label, exact: true }).click();
    for (const response of await Promise.all(writes)) expect(response.ok()).toBe(true);
    // Applying the Profile can remount the catalog. Read back the persisted values.
    await page.reload();
    await page.getByRole('button', { name: 'Browse plugins' }).click();
    await page.getByRole('button', { name: 'Terminal settings', exact: true }).click();
  }
  await submit('Save configuration', 'PUT');
  await expect(timeout).toHaveValue('45678');
  await expect(defaultMode).toHaveValue('automatic');
  await submit('Restore defaults', 'DELETE');
  await expect(timeout).toHaveValue(inherited);
  await expect(defaultMode).toHaveValue('standard');
});

test('the optional continuation menu follows the active session', async ({ page, launch }) => {
  const { host } = await launch({ reply: () => 'Ready for review.' });
  await openApp(page, host);
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  const button = page.getByRole('button', { name: /Auto continue/i });
  await expect(button).toHaveAccessibleName(/Recovery only/);
  await patchSettings(host, [{ id: 'auto-continue', config: { defaultMode: 'off' } }]);
  await expect(button).toHaveAccessibleName(/Off/);
  await button.click();
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveText('Off');
  await expect(page.getByRole('menuitem', { name: 'Pause', exact: true })).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'Recovery only', exact: true }).click();
  await draft.fill('Check the current task');
  const creation = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/conversations'),
  );
  await draft.press('Enter');
  expect((await creation).postDataJSON().options['auto-continue']).toBe('recovery');
  await expect(page.getByText('Ready for review.', { exact: true }).first()).toBeVisible();
  await expect(button).toHaveAccessibleName(/Recovery only/);
  for (const width of [1240, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await button.click();
    const menu = page.getByRole('menu', { name: /Auto continue/ });
    await expectInViewport(menu, { width, height: 800 });
    await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveText('Recovery only');
    await expect(menu.getByRole('menuitemradio')).toHaveCount(3);
    await page.keyboard.press('Escape');
  }
  await button.click();
  await page.keyboard.press('Enter');
  await expect(button).toBeFocused();
  await button.click();
  await page.getByRole('menuitemradio', { name: 'Autonomous loop', exact: true }).click();
  await expect(button).toHaveAccessibleName(/Autonomous loop/);
  await button.click();
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveText('Autonomous loop');
  await expect(page.getByRole('menuitem', { name: 'Pause', exact: true })).toHaveCount(0);
  await page.getByRole('menuitemradio', { name: 'Off', exact: true }).click();
  await expect(button).toHaveAccessibleName(/Off/);
  await patchSettings(host, [{ id: 'auto-continue', disabled: true }]);
  await expect(button).toHaveCount(0);
  await expect(draft).toBeVisible();
});
