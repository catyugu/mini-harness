import { writeClientFixture, installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProviderConfiguration, writeProviderConfiguration } from '../support/mock-provider.ts';
import {
  addWebProfileEntries,
  browserTest as test,
  modelSearch,
  suggestions,
  modelButton,
  chooseModel,
  firstAnswerTimeout,
  expectInViewport,
  openApp,
  patchSettings,
} from '../support/browser.ts';

declare global {
  var __disposeReplacementTitle: (() => void) | undefined;
}

test('workspace references and uploaded files stay with their conversation draft', async ({
  page,
  launch,
}) => {
  const { host, mock } = await launch({
    prepare(paths) {
      const workspace = join(paths.home, 'default-workspace');
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, 'notes.md'), '# Notes\nTask details');
      const skill = join(paths.home, 'skills', 'review');
      mkdirSync(skill, { recursive: true });
      writeFileSync(
        join(skill, 'SKILL.md'),
        '---\nname: review\ndescription: Review the work\n---\n\nReview carefully.',
      );
    },
  });
  await page.setViewportSize({ width: 1440, height: 760 });
  await openApp(page, host);
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('/rev');
  await suggestions(page)
    .getByRole('option', { name: /Review the work/ })
    .click();
  await draft.press('End');
  await draft.press('Space');
  await draft.press('@');
  await suggestions(page).getByRole('option', { name: 'notes.md', exact: true }).click();
  await draft.getByRole('button', { name: 'notes.md', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await expect(panel.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close workspace panel' }).click();

  await draft.fill('Read this /skill:review /file');
  const chooser = page.waitForEvent('filechooser');
  await draft.press('Enter');
  const archive = Buffer.from([0x50, 0x4b, 3, 4, 0, 0xff]);
  await (
    await chooser
  ).setFiles([
    { name: 'task.txt', mimeType: 'text/plain', buffer: Buffer.from('ATTACHED TASK') },
    { name: 'upload.zip', mimeType: 'application/zip', buffer: archive },
  ]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  await expect(page.getByRole('button', { name: 'Preview task.txt' })).toBeVisible();
  expect(JSON.stringify(mock.requests[0])).toContain('Review carefully.');

  await draft.fill('Keep this draft');
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(draft.locator('.cm-placeholder')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Conversation tree' })
    .getByRole('button', { name: /^Read this \/skill:review$/, exact: true })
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
  await downloadArchive('upload.zip');
  await page.getByRole('button', { name: 'Preview task.txt' }).click();
  await expect(panel.getByText('ATTACHED TASK', { exact: true })).toBeVisible();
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
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'draft.zip' })).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: 'task.txt' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('ATTACHED TASK', { exact: true })).toBeVisible();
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
        reasoning: true,
      });
      writeProviderConfiguration(paths.home, {
        ...models,
        id: 'alt-catalog',
        name: 'Secondary Provider',
        models: [{ ...first, name: secondaryName }],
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
  await openApp(page, host);
  await modelButton(page).click();
  const rootMenu = page.getByRole('menu', { name: 'Choose model', exact: true });
  await rootMenu.locator('[data-model-root]').click();
  const models = page.getByRole('menu', { name: 'Configured models', exact: true });
  const search = modelSearch(page);
  await expect(search).toBeFocused();
  await expect(models.getByRole('menuitemradio')).toHaveCount(3);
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
});

test('video attachments play in a dialog and workspace references play in the panel', async ({
  page,
  launch,
}) => {
  const video = readFileSync(new URL('../fixtures/preview.webm', import.meta.url));
  const { host } = await launch({
    prepare(paths) {
      const cwd = join(paths.home, 'default-workspace');
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, 'clip.webm'), video);
    },
  });
  await page.setViewportSize({ width: 390, height: 700 });
  await openApp(page, host);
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
  const chooser = await choosing;
  await patchSettings(host, [{ id: 'approval', disabled: true }]);
  await expect(page.getByRole('button', { name: /^Approval:/ })).toHaveCount(0);
  await chooser.setFiles({ name: 'second.webm', mimeType: 'video/webm', buffer: video });
  await expect(page.getByRole('button', { name: 'Preview second.webm' })).toBeVisible();
  await expect(card).toBeVisible();

  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Watch @"clip.webm"');
  const reference = page.locator('#prompt').getByRole('button', { name: 'clip.webm', exact: true });
  await reference.click();
  const panel = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(panel.locator('video[controls]')).toBeVisible();
  await expect(page.locator('[data-media-preview]')).toHaveCount(0);
});

test('a profile can send and observe a run through a replacement conversation view', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'simple-conversation');
      mkdirSync(folder);
      writeClientFixture(
        folder,
        `
import { jsx, jsxs } from 'react/jsx-runtime';
export const inject = [
  'miniSessions', 'miniSelection', 'miniComposer', 'locale',
  'miniModels', 'miniPermissions', 'miniSlots', 'miniPages',
];

export function apply(ctx) {
  const { miniComposer, miniModels } = ctx;
  const current = ctx.miniSessions.current;
  globalThis.__disposeReplacementTitle = ctx.miniSlots.inject('header.title', () => ctx.miniSlots.register({ name: 'header.title' },
    function ReplacementTitle() {
      return jsx('strong', { id: 'viewTitle', children: 'Replacement conversation' });
    }));
  ctx.miniSlots.inject('main', () => ctx.miniSlots.register({ name: 'main', key: ctx.miniPages.mainKey, locale: 'common', inject: () => ({
    hooks: { session: current, models: miniModels },
    async send() {
      await ctx.miniPermissions.set(ctx.miniSelection.activeConversation, 'readOnly');
      miniComposer.setText('Replacement view input');
      await miniComposer.send();
    },
  }) }, function Replacement({ signal, useSession, useModels, send }) {
    const response = useSession(value => value?.data?.timeline.findLast(
      entry => entry.type === 'message' && entry.role === 'assistant',
    )?.content[0]?.text);
    const available = useModels(value => value.models.some(model => model.configured));
    return jsxs('section', { children: [
      jsx('button', { disabled: !available, children: 'Send from replacement', onClick: async () => {
        if (signal.aborted) return;
        await send();
      } }),
      jsx('output', { children: response }),
    ] });
  }));
}
`,
      );
      installClientFixture(paths, 'simple-conversation');
      addWebProfileEntries(paths, [
        { id: 'conversation', disabled: true },
        { insert: [{ id: 'simple-conversation', name: 'simple-conversation' }] },
      ]);
    },
  });
  await openApp(page, host);
  await expect(page.locator('#viewTitle')).toHaveText('Replacement conversation');
  const session = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/conversations'),
  );
  await page.getByRole('button', { name: 'Send from replacement' }).click();
  const {
    session: { id },
  } = await (await session).json();
  const permission = await page.request.get(host.url + '/api/sessions/' + id + '/permissions', {
    headers: { Authorization: 'Bearer ' + host.token },
  });
  expect(await permission.json()).toBe('readOnly');
  await expect(page.getByRole('status').filter({ hasText: 'Mock response' })).toBeVisible();
  await page.evaluate(() => globalThis.__disposeReplacementTitle?.());
  await expect(page.locator('#viewTitle')).toHaveCount(0);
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
  await approval.getByRole('option', { name: 'Auto-approve' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('button', { name: 'Approval: Auto-approve' })).toBeEnabled();
  await page.getByRole('button', { name: 'Approval: Auto-approve' }).click();
  await approval.getByRole('option', { name: 'Ask when needed' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await patchSettings(host, [{ id: 'approval', disabled: true }]);
  await expect(page.getByRole('button', { name: /^Approval:/ })).toHaveCount(0);
  await patchSettings(host, [{ id: 'approval', disabled: false }]);
  await expect(page.getByRole('button', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await patchSettings(host, [{ id: 'terminal', disabled: true }]);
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
    'aria-selected',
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
  await page.getByRole('button', { name: 'Approval settings', exact: true }).click();
  const defaultMode = page.getByRole('combobox', { name: 'Default approval mode', exact: true });
  await expect(defaultMode).toHaveValue('standard');
  await defaultMode.selectOption('automatic');
  await expect(defaultMode).toHaveValue('automatic');
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/settings/plugins/approval'),
  );
  await page.getByRole('button', { name: 'Save configuration', exact: true }).click();
  expect((await saved).ok()).toBe(true);
});
