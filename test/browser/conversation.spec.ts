import { transferSizes, holdUpload } from '../support/uploads.ts';
import { expect, type Locator, type Request } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  const button = (name: string | RegExp) => page.getByRole('button', { name });
  const fileInput = page.locator('#composer input[type=file]');
  const assistant = page.locator('[data-message-role=assistant]');
  async function chooseFiles(trigger: () => Promise<void>) {
    const choice = page.waitForEvent('filechooser');
    await trigger();
    return choice;
  }
  const uploads = '**/api/attachment-drafts/**';
  const isUpload = (request: Request) =>
    request.method() === 'PUT' && new URL(request.url()).pathname.startsWith('/api/attachment-drafts/');
  const draftOf = (url: string) => new URL(url).pathname.split('/')[3];
  const colors = [
    [1440, 'light'],
    [390, 'dark'],
  ] as const;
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
  for (const [width, colorScheme] of colors) {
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
  const attachedNotes = panel
    .getByRole('tabpanel', { name: 'notes.md' })
    .filter({ hasText: 'ATTACHED TASK' });
  const closePanel = () => panel.getByRole('button', { name: 'Close workspace panel' }).click();
  const newConversation = () => page.getByLabel('New conversation', { exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await closePanel();

  const uploadRequests: string[] = [];
  page.context().on('request', (request: Request) => {
    if (isUpload(request)) uploadRequests.push(request.url());
  });
  const activeWorkers = new Set<unknown>();
  let workersStarted = 0;
  page.on('worker', (worker) => {
    workersStarted++;
    activeWorkers.add(worker);
    worker.once('close', () => activeWorkers.delete(worker));
  });
  const original = 'Read this /skill:review @"notes.md"';
  await draft.fill(original + ' /file');
  const chooser = await chooseFiles(() => draft.press('Enter'));
  const archive = Buffer.from([0x50, 0x4b, 3, 4, 0, 0xff]);
  await chooser.setFiles([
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
  const firstDraft = draftOf(uploadRequests[0]!);
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const create = '**/api/conversations';
  const isCreate = (request: Request) =>
    request.method() === 'POST' && new URL(request.url()).pathname === '/api/conversations';
  const submissionError = page.locator('#submissionError');
  // Keep interception stable while session updates triggered by the accepted POST are in flight.
  const lostReplies = [400, 201];
  await page.route(create, async (route) => {
    const status = lostReplies.shift();
    if (!status) return route.continue();
    const data = route.request().postDataJSON();
    const options =
      status === 400 ? { postData: { ...data, model: { provider: 'missing', id: 'missing' } } } : undefined;
    const response = await route.fetch(options);
    expect(response.status()).toBe(status);
    if (status === 400) expect(await response.text()).toContain('Unknown model');
    else {
      const reused = await route.fetch({ postData: { ...data, messageId: data.messageId + '-other' } });
      expect(reused.status(), 'a second create cannot use the still-open draft').toBe(409);
    }
    await route.abort('connectionreset');
  });
  async function loseCreateReply() {
    const sent = page.waitForRequest(isCreate);
    await send.click();
    await expect(submissionError).toContainText('Failed to fetch');
    return (await sent).postDataJSON();
  }

  await draft.fill('An edit can replace this rejected submission');
  const rejected = await loseCreateReply();
  const identity = { references: rejected.references, messageId: rejected.messageId };
  expect(rejected.references.attachments.split(':')[0]).toBe(firstDraft);
  expect(rejected).not.toHaveProperty('draftId');
  expect(rejected.messageId).toEqual(expect.any(String));
  expect(rejected.messageId).not.toBe(firstDraft);
  expect(await sessions()).toHaveLength(0);
  expect(mock.requests).toHaveLength(0);

  await draft.fill(original);
  expect(await loseCreateReply()).toMatchObject({ ...identity, message: original });

  const unsent = 'An edit after acceptance must not be silently discarded';
  await draft.fill(unsent);
  const conflictReply = page.waitForResponse((response) => isCreate(response.request()));
  await send.click();
  const conflictResponse = await conflictReply;
  expect(conflictResponse.status()).toBe(409);
  expect(await conflictResponse.json()).toMatchObject({ code: 'submission_changed' });
  expect(conflictResponse.request().postDataJSON()).toMatchObject({ ...identity, message: unsent });
  await expect(submissionError).toBeVisible();
  await expect(draft).toHaveText(unsent);
  expect(await sessions()).toHaveLength(1);

  await draft.fill(original);
  const retried = page.waitForRequest(isCreate);
  await send.click();
  expect((await retried).postDataJSON()).toMatchObject({ ...identity, message: original });
  await expect(assistant).toHaveText('Mock response');
  await expect(page.locator('[data-message-role=user]')).toHaveCount(1);
  await expect(button('Preview notes.md')).toBeVisible();
  expect(await sessions()).toHaveLength(1);
  expect(mock.requests).toHaveLength(1);
  expect(uploadRequests).toHaveLength(2);
  const prompt = JSON.stringify(mock.requests[0]);
  expect(prompt).toContain('Review carefully.');
  expect(prompt).toContain('notes.md');
  expect(prompt).not.toContain('Task details');

  await draft.fill('Keep this draft');
  await newConversation();
  await expect(draft.locator('.cm-placeholder')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Conversation tree' })
    .getByRole('button', { name: /^Read this \/skill:review/ })
    .click();
  await expect(draft).toHaveText('Keep this draft');
  async function downloadFrom(controls: Locator, name: string, bytes: Buffer) {
    const download = page.waitForEvent('download');
    await controls.getByRole('button', { name: 'Download file' }).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe(name);
    expect(readFileSync(await saved.path())).toEqual(bytes);
  }
  const downloadArchive = async (name: string) => {
    await button('Preview ' + name).click();
    const preview = panel.getByRole('tabpanel', { name, exact: true });
    await expect(preview.getByText('Preview unavailable for this file.')).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Copy file' })).toBeHidden();
    await downloadFrom(preview, name, archive);
  };
  await patchSettings(host, [{ id: 'attachment-input', disabled: true }]);
  await expect(button('Attach files')).toHaveCount(0);
  await downloadArchive('upload.zip');
  await button('Preview notes.md').click();
  await expect(attachedNotes).toBeVisible();
  await patchSettings(host, [{ id: 'attachment-input', disabled: false }]);
  const memoryPicker = await chooseFiles(() => button('Attach files').click());
  await memoryPicker.setFiles({ name: 'draft.zip', mimeType: 'application/zip', buffer: archive });
  await downloadArchive('draft.zip');
  await expect.poll(() => uploadRequests.length).toBe(3);
  expect(draftOf(uploadRequests[2]!)).not.toBe(firstDraft);
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'draft.zip' })).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: 'notes.md', selected: true })).toBeVisible();
  await expect(attachedNotes).toBeVisible();
  await closePanel();
  await newConversation();
  await page.setViewportSize({ width: 390, height: 700 });
  await fileInput.setInputFiles({
    name: 'upload.webm',
    mimeType: 'video/webm',
    buffer: video,
  });
  const card = button('Preview upload.webm');
  await card.click();
  const media = page.getByRole('dialog', { name: 'upload.webm' });
  const playback = media.locator('video[controls]');
  await expect(playback).toBeVisible();
  await expect.poll(() => playback.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThan(1);
  await downloadFrom(media, 'upload.webm', video);
  await media.getByRole('button', { name: 'Close preview' }).click();
  await expect(card).toBeFocused();

  // Changing the toolbar contributions must not detach an in-flight file chooser.
  const videoChooser = await chooseFiles(() => button('Attach files').click());
  await patchSettings(host, [
    { id: 'approval', disabled: true },
    { id: 'inspect', disabled: true },
  ]);
  await expect(button(/^Approval:/)).toHaveCount(0);
  const secondName = 'second-video-with-a-long-name-for-the-upload-card.webm';
  await videoChooser.setFiles({ name: secondName, mimeType: 'video/webm', buffer: video });
  const secondCard = button('Preview ' + secondName);
  await expect(secondCard).toBeVisible();
  await expect(card).toBeVisible();
  const slowPayload = Buffer.alloc(1024 * 1024, 0x6b);
  const firstChunk = slowPayload.subarray(0, 128 * 1024);
  const heldNames = new Set(['cancel.bin', 'remove.bin']);
  const activeSizes = () => transferSizes(paths.home);
  const upstream = new Set<ReturnType<typeof holdUpload>['request']>();
  await page.context().route(uploads, async (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.continue();
    const headers = await request.allHeaders();
    const metadata = JSON.parse(decodeURIComponent(headers['x-mini-harness-upload']!));
    if (!heldNames.delete(metadata.name)) return route.continue();
    const { request: outgoing, closed } = holdUpload(request.url(), headers, firstChunk);
    upstream.add(outgoing);
    await closed;
    upstream.delete(outgoing);
    await route.abort('aborted').catch(() => {});
  });
  try {
    for (const operation of ['cancel', 'remove']) {
      const name = operation + '.bin';
      await fileInput.setInputFiles({
        name,
        mimeType: 'application/octet-stream',
        buffer: slowPayload,
      });
      await expect.poll(activeSizes).toContain(firstChunk.length);
      await expect(page.getByRole('progressbar', { name: 'Upload progress for ' + name })).toBeVisible();
      if (operation === 'cancel') {
        await button('Cancel upload of ' + name).click();
        await expect(button('Retry upload of ' + name)).toBeVisible();
        await expect.poll(activeSizes).not.toContain(firstChunk.length);
        await button('Retry upload of ' + name).click();
        await expect(page.getByRole('progressbar', { name: 'Upload progress for ' + name })).toHaveCount(0);
      }
      const remove = button('Remove ' + name);
      await remove.click();
      await expect(remove).toHaveCount(0);
      await expect.poll(activeSizes).not.toContain(firstChunk.length);
      await expect.poll(activeSizes).not.toContain(slowPayload.length);
      await expect(card).toBeVisible();
      await expect.poll(() => activeWorkers.size).toBe(0);
    }
  } finally {
    for (const request of upstream) request.destroy();
    await page.context().unroute(uploads);
  }
  await expect(send).toBeEnabled();
  await expect(page.getByText('Uploaded', { exact: true })).toHaveCount(0);
  const removeSecond = button('Remove ' + secondName);
  await expect(removeSecond).toHaveAttribute('title', 'Remove ' + secondName);
  for (const [width, colorScheme] of colors) {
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

  await draft.fill('Watch @"clip.webm"');
  const reference = page.locator('#prompt').getByRole('button', { name: 'clip.webm', exact: true });
  await reference.click();
  const mobilePanel = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(mobilePanel.locator('video[controls]')).toBeVisible();
  await expect(page.locator('[data-media-preview]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await patchSettings(host, [{ id: 'attachment-input', disabled: true }]);
  await expect(button('Attach files')).toHaveCount(0);
  await expect(fileInput).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('uploads-disabled.png') });
  const before = uploadRequests.length;
  await draft.fill('Check ');
  await draft.press('@');
  await suggestions(page).getByRole('option', { name: 'notes.md', exact: true }).click();
  await send.click();
  await expect(assistant).toHaveText('Mock response');
  expect(mock.requests).toHaveLength(2);
  expect(JSON.stringify(mock.requests.at(-1))).toContain('notes.md');
  expect(JSON.stringify(mock.requests.at(-1))).not.toContain('Task details');
  expect(uploadRequests).toHaveLength(before);
  await button('Edit message').click();
  await expect(draft.getByRole('button', { name: 'notes.md', exact: true })).toBeVisible();
  await send.click();
  await expect(assistant).toHaveText('Mock response');
  await expect.poll(() => mock.requests.length).toBe(3);
  expect(uploadRequests).toHaveLength(before);
  await patchSettings(host, [{ id: 'attachment-input', disabled: false }]);
  await expect(button('Attach files')).toHaveCount(1);
  const add = async () => {
    const put = page.context().waitForEvent('request', isUpload);
    await fileInput.setInputFiles({
      name: 'discard.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Discard this draft'),
    });
    return draftOf((await put).url());
  };
  async function discard() {
    await draft.fill('/discard');
    await draft.press('Enter');
  }
  const oldDraft = await add();
  await discard();
  await expect(button('Remove discard.txt')).toHaveCount(0);
  await expect.poll(activeSizes).toEqual([]);
  expect(await add()).not.toBe(oldDraft);
  await draft.fill('Keep @"notes.md"');
  const workspaceReference = draft.getByRole('button', { name: 'notes.md', exact: true });
  await expect(workspaceReference).toBeVisible();
  await button('Remove discard.txt').click();
  await expect(workspaceReference).toBeVisible();
  await expect.poll(activeSizes).toEqual([]);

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
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  const requestsBeforeReferenceEdit = uploadRequests.length;
  await draft.fill('Keep the uploads without a reference');
  await expect(workspaceReference).toHaveCount(0);
  for (const source of ['drop', 'paste']) await expect(button('Remove ' + source + '.txt')).toBeVisible();
  expect(uploadRequests).toHaveLength(requestsBeforeReferenceEdit);
  await discard();
  await expect.poll(activeSizes).toEqual([]);
});

test('the model picker filters providers and restores an accepted choice after reload', async ({
  page,
  launch,
}) => {
  const secondaryName = 'Secondary Model with extended context and reasoning preview';
  const { host, mock, paths } = await launch({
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
  const setRecent = (id: string | null) =>
    patchSettings(host, [
      { id: 'recent-model', config: { model: id ? { provider: 'local-mock', id } : null } },
    ]);
  await setRecent(null);
  await openApp(page, host);
  await expect(modelButton(page)).toHaveAccessibleName('Choose model');
  const draft = page.getByRole('textbox', { name: 'Message' });
  await draft.fill('New model conversation');
  await draft.press('Enter');
  await expect(page.locator('#submissionError')).toContainText('Configure a model before sending a message');
  await setRecent('mock-model');
  await expect(modelButton(page)).toHaveAccessibleName('Model: Mock Model');
  await setRecent('second-model');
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
  await setRecent('mock-model');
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
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const {
    id,
    models: [first],
    ...provider
  } = readProviderConfiguration(paths.home);
  await setRecent('mock-model');
  await patchSettings(host, [
    { id: 'pi', config: { providers: { [id]: { ...provider, models: [first] } } } },
  ]);
  await expect(page.getByRole('button', { name: '模型：Mock Model', exact: true })).toBeVisible();
  const followUp = page.getByRole('textbox', { name: '消息', exact: true });
  await followUp.fill('Continue after the branch model was removed');
  await followUp.press('Enter');
  await expect(page.locator('[data-message-role=assistant]')).toHaveCount(2);
  expect(mock.requests.at(-1)?.model).toBe('mock-model');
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
  const approvalButton = (mode = 'Ask when needed') =>
    page.getByRole('button', { name: 'Approval: ' + mode });
  const approval = page.getByRole('listbox', { name: 'Approval' });
  await expect(approvalButton()).toBeEnabled();
  await expect(approvalButton()).toHaveText('');
  for (const [before, after] of [
    ['Ask when needed', 'Full trust'],
    ['Full trust', 'Ask when needed'],
  ] as const) {
    await approvalButton(before).click();
    await approval.getByRole('option', { name: after }).click();
    await expect(approval).toBeHidden();
    await expect(approvalButton(after)).toBeEnabled();
  }

  await patchSettings(host, [{ id: 'approval', disabled: true }]);
  await expect(page.getByRole('button', { name: /^Approval:/ })).toHaveCount(0);
  await patchSettings(host, [{ id: 'approval', disabled: false }]);
  await expect(approvalButton()).toBeEnabled();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Built-in plugins').click();
  const terminal = page.getByRole('switch', { name: 'Terminal', exact: true });
  await expect(page.getByRole('switch', { name: 'Approval', exact: true })).toHaveCount(0);
  await terminal.click();
  await expect(terminal).not.toBeChecked();
  const gate = Promise.withResolvers<void>();
  await page.route(
    host.url + '/api/settings',
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await terminal.click();
    await expect(terminal).toHaveAttribute('aria-busy', 'true');
    await expect(terminal).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(terminal).toBeHidden();
  } finally {
    gate.resolve();
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Built-in plugins').click();
  await expect(terminal).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(approvalButton()).toBeEnabled();
  const configured = await page.request.patch(permission, {
    headers,
    data: { mode: 'readOnly' },
    maxRetries: 1,
  });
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
  async function terminalSettings() {
    await page.getByRole('button', { name: 'Browse plugins' }).click();
    await page.getByRole('button', { name: 'Terminal settings', exact: true }).click();
  }
  await terminalSettings();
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
    await terminalSettings();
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
