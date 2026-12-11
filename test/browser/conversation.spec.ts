import { installClientFixture } from '../support/plugin-fixture.ts';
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
  openApp,
  patchSettings,
} from '../support/browser.ts';

test('two native conversation factories keep drafts, commands and feedback on their own scope', async ({
  page,
  launch,
}) => {
  const { host, mock } = await launch({
    reply: () => 'Mock response\n\n```ts\nconst answer = 42;\n```',
    prepare(paths) {
      const models = readProviderConfiguration(paths.home);
      models.models.push({ ...models.models[0]!, id: 'second-model', name: 'Second Model' });
      writeProviderConfiguration(paths.home, models);
      const folder = join(paths.plugins, 'paired-conversations');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import { useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
export const inject = ['miniSlots', 'miniSessions', 'miniWorkspaces', 'miniComposer'];
export function apply(ctx) {
  const Content = ctx.miniSlots.factory('conversation.content');
  const Compact = ctx.miniSlots.factory('conversation.content', { widthControls: () => null });
  ctx.miniSlots.register('conversation.chat.markdown.fence', ({ language, children }) =>
    jsx('figure', { 'data-native-fence': language, children }), { id: 'fixture-fence' });
  ctx.miniComposer.command({
    name: 'scope-error',
    description: { en: 'Report an error in this occurrence', zh: '在当前视图显示错误' },
    run() { throw new Error('Scoped command failure'); },
  });
  ctx.miniSlots.register('main', ctx.miniSlots.bind(() => ({
    Content, Compact,
    async create() {
      const workspaceId = ctx.miniWorkspaces.getSnapshot()[0]?.id;
      if (!workspaceId) throw new Error('Fixture workspace unavailable');
      const first = await ctx.miniSessions.create(workspaceId, { message: 'First source', attachments: [] });
      const second = await ctx.miniSessions.create(workspaceId, { message: 'Second source', attachments: [] });
      return { workspaceId, first: first.id, second: second.id };
    },
  }), 'common')(function Pair({ Content, Compact, create }) {
    const [pair, setPair] = useState();
    const [firstVisible, setFirstVisible] = useState(true);
    if (!pair) return jsx('button', {
      onClick: async () => setPair(await create()), children: 'Create paired conversations',
    });
    const view = (name, sessionId, View) => jsx('section', {
      'aria-label': name,
      style: { display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' },
      children: jsx(View, {
        scope: { kind: 'session', sessionId }, workspaceId: pair.workspaceId, hideChrome: true,
      }),
    }, sessionId);
    return jsxs('div', { style: { display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', height: '100%' },
      children: [
        jsx('button', { onClick: () => setFirstVisible(!firstVisible),
          children: firstVisible ? 'Hide first occurrence' : 'Restore first occurrence' }),
        jsxs('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, minHeight: 0 },
          children: [
            firstVisible && view('First scoped conversation', pair.first, Content),
            view('Second scoped conversation', pair.second, Compact),
          ],
        }),
      ],
    });
  }), { key: 'conversation', priority: 10 });
}
`,
      );
      installClientFixture(paths, 'paired-conversations');
      addWebProfileEntries(paths, [
        { insert: [{ id: 'paired-conversations', name: 'paired-conversations' }] },
      ]);
    },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Create paired conversations' }).click();
  const first = page.getByRole('region', { name: 'First scoped conversation', exact: true });
  const second = page.getByRole('region', { name: 'Second scoped conversation', exact: true });
  await expect(first.locator('.message.assistant')).toContainText('Mock response', firstAnswerTimeout);
  await expect(second.locator('.message.assistant')).toContainText('Mock response', firstAnswerTimeout);
  await expect(first.locator('[data-native-fence=ts]')).toHaveCount(1);
  await expect(second.locator('[data-native-fence=ts]')).toHaveCount(1);
  const firstPrompt = first.getByRole('textbox', { name: 'Message', exact: true });
  const secondPrompt = second.getByRole('textbox', { name: 'Message', exact: true });
  expect(await firstPrompt.getAttribute('aria-controls')).not.toBe(
    await secondPrompt.getAttribute('aria-controls'),
  );
  await expect(first.getByRole('button', { name: 'Use full width', exact: true })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Use full width', exact: true })).toHaveCount(0);
  await firstPrompt.fill('First draft survives');
  await first.locator('input[name=attachments]').setInputFiles({
    name: 'first-draft.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Independent attachment'),
  });
  await expect(second.getByText('first-draft.txt', { exact: true })).toHaveCount(0);
  await secondPrompt.fill('/model');
  await secondPrompt.press('Enter');
  const search = second.getByRole('combobox', { name: 'Search models', exact: true });
  await expect(search).toBeVisible();
  await expect(first.getByRole('combobox', { name: 'Search models', exact: true })).toBeHidden();
  await search.fill('second-model');
  await search.press('Enter');
  await expect(second.getByRole('button', { name: 'Model: Second Model', exact: true })).toBeVisible();
  await expect(first.getByRole('button', { name: 'Model: Second Model', exact: true })).toHaveCount(0);
  await secondPrompt.fill('/scope-error');
  await secondPrompt.press('Enter');
  await expect(second.getByRole('status').filter({ hasText: 'Scoped command failure' })).toBeVisible();
  await expect(first.getByText('Scoped command failure', { exact: true })).toHaveCount(0);
  await secondPrompt.fill('Second scoped follow-up');
  await second.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(second.locator('.message.assistant')).toHaveCount(2);
  expect(mock.requests.at(-1)?.model).toBe('second-model');
  await expect(firstPrompt).toHaveText('First draft survives');
  await expect(first.locator('.message.assistant')).toHaveCount(1);
  await secondPrompt.fill('Second draft survives');
  await page.getByRole('button', { name: 'Hide first occurrence' }).click();
  await expect(first).toHaveCount(0);
  await expect(secondPrompt).toHaveText('Second draft survives');
  await page.getByRole('button', { name: 'Restore first occurrence' }).click();
  await expect(firstPrompt).toHaveText('First draft survives');
  await expect(first.getByText('first-draft.txt', { exact: true })).toBeVisible();
  await expect(secondPrompt).toHaveText('Second draft survives');
});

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
  await expect(panel.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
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
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');
  await expect(page.getByRole('button', { name: 'Preview task.txt' })).toBeVisible();
  expect(JSON.stringify(mock.requests[0])).toContain('Review carefully.');

  await draft.fill('Keep this draft');
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(page.locator('.composer-placeholder')).toBeVisible();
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
  await modelSearch(page).fill('private-only');
  await expect(page.getByText('No matching models.')).toBeVisible();
  await modelSearch(page).press('Escape');
  await chooseModel(page, 'local-mock second-model');
  await expect(modelButton(page)).toHaveText('Second Model');
  const thinking = page.getByRole('combobox', { name: /^Thinking level:/ });
  await expect(thinking).toHaveAttribute('aria-label', 'Thinking level: Default');
  const modelBounds = await modelButton(page).boundingBox();
  const thinkingBounds = await thinking.boundingBox();
  const sendBounds = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox();
  expect(thinkingBounds!.x - modelBounds!.x - modelBounds!.width).toBeLessThan(16);
  expect(sendBounds!.x - thinkingBounds!.x - thinkingBounds!.width).toBeLessThan(16);
  await thinking.click();
  const levels = page.getByRole('listbox', { name: 'Thinking level', exact: true });
  await expect(levels).toBeVisible();
  await levels.getByRole('option', { name: 'High', exact: true }).click();
  await expect(thinking).toHaveAttribute('aria-label', 'Thinking level: High');
  await page.getByRole('textbox', { name: 'Message' }).fill('New model conversation');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response', firstAnswerTimeout);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  expect(mock.requests.at(-1)?.model).toBe('second-model');
  await expect(thinking).toHaveAttribute('aria-label', 'Thinking level: High');
  await page.reload();
  await expect(modelButton(page)).toHaveText('Second Model');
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
  await page.locator('form.composer input[type=file]').setInputFiles({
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
  await expect(page.getByRole('combobox', { name: /^Approval:/ })).toHaveCount(0);
  await chooser.setFiles({ name: 'second.webm', mimeType: 'video/webm', buffer: video });
  await expect(page.getByRole('button', { name: 'Preview second.webm' })).toBeVisible();
  await expect(card).toBeVisible();

  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Watch @"clip.webm"');
  const reference = page
    .getByRole('textbox', { name: 'Message', exact: true })
    .getByRole('button', { name: 'clip.webm', exact: true });
  await reference.click();
  const panel = page.getByRole('dialog', { name: 'Workspace panel' });
  await expect(panel.locator('video[controls]')).toBeVisible();
  await expect(page.locator('.file-media-dialog')).toHaveCount(0);
});

test('a profile can send and observe a run through a replacement conversation view', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'simple-conversation');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import { jsx, jsxs } from 'react/jsx-runtime';
export const inject = [
  'miniSessions', 'miniSelection', 'miniComposer', 'locale',
  'miniModels', 'miniPermissions', 'miniSlots',
];

export function apply(ctx) {
  const { miniComposer, miniModels } = ctx;
  const current = ctx.miniSessions.current;
  ctx.miniSlots.register('main', ctx.miniSlots.bind((_owner, signal) => ({
    hooks: { session: current, models: miniModels },
    async send() {
      const sessionId = current.identity.getSnapshot();
      const scope = sessionId ? { kind: 'session', sessionId } : { kind: 'root' };
      const workspaceId = ctx.miniSelection.selectedWorkspace;
      await ctx.miniPermissions.forScope(scope, signal, {
        getSnapshot: () => workspaceId, subscribe: () => () => {},
      }).set('readOnly');
      miniComposer.setText('Replacement view input');
      await miniComposer.send();
    },
  }), 'common')(function Replacement({ signal, useSession, useModels, send }) {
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
  }), { key: 'conversation', metadata: { primary: true } });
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
});

test('unavailable conversation permissions do not appear as Normal', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Permission test');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByLabel('Latest run')).toHaveAttribute('data-state', 'completed', { timeout: 20000 });
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');
  const headers = { Authorization: 'Bearer ' + host.token };
  const id = await page.evaluate(() => sessionStorage.getItem('mini-harness-active'));
  const permission = host.url + '/api/sessions/' + id + '/permissions';
  await expect(page.getByRole('combobox', { name: 'Approval: Ask when needed' })).toBeEnabled();
  await expect(page.getByRole('combobox', { name: 'Approval: Ask when needed' })).toHaveText('');
  const approval = page.getByRole('listbox', { name: 'Approval' });
  await page.getByRole('combobox', { name: 'Approval: Ask when needed' }).click();
  await approval.getByRole('option', { name: 'Auto-approve' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Approval: Auto-approve' })).toBeEnabled();
  await page.getByRole('combobox', { name: 'Approval: Auto-approve' }).click();
  await approval.getByRole('option', { name: 'Ask when needed' }).click();
  await expect(approval).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await patchSettings(host, [{ id: 'approval', disabled: true }]);
  await expect(page.getByRole('combobox', { name: /^Approval:/ })).toHaveCount(0);
  await patchSettings(host, [{ id: 'approval', disabled: false }]);
  await expect(page.getByRole('combobox', { name: 'Approval: Ask when needed' })).toBeEnabled();

  await patchSettings(host, [{ id: 'terminal', disabled: true }]);
  await expect(page.getByRole('combobox', { name: 'Approval: Ask when needed' })).toBeEnabled();
  const configured = await page.request.patch(permission, { headers, data: { mode: 'readOnly' } });
  expect(configured.ok()).toBe(true);
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(permission, async (route) => {
    await promise;
    await route.continue();
  });
  try {
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Tool access: Unavailable' })).toBeDisabled();
  } finally {
    resolve();
  }
  await expect(page.getByRole('combobox', { name: 'Tool access: Read-only' })).toBeEnabled();
  await expect(page.getByRole('combobox', { name: 'Tool access: Read-only' })).toHaveText('');
  await page.unroute(permission);
  await page.route(permission, (route) =>
    route.fulfill({ status: 503, json: { error: 'Permission read failed' } }),
  );
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Tool access: Unavailable' })).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Tool access: Normal' })).toHaveCount(0);
  await page.unroute(permission);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await page.getByRole('button', { name: 'Approval settings', exact: true }).click();
  const defaultMode = page.getByRole('combobox', { name: 'Default approval mode' });
  await expect(page.locator('input[name="defaultMode"]')).toHaveValue('standard');
  await defaultMode.click();
  await page
    .getByRole('listbox', { name: 'Default approval mode' })
    .getByRole('option', { name: 'Auto-approve', exact: true })
    .click();
  await expect(page.locator('input[name="defaultMode"]')).toHaveValue('automatic');
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/settings/plugins/approval'),
  );
  await page.getByRole('button', { name: 'Save configuration', exact: true }).click();
  expect((await saved).ok()).toBe(true);
});
