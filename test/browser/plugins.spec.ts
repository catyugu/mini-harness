import { build, mergeConfig } from 'vite';
import { browserLibrary } from '@mini-harness/build';
import { writeClientFixture, installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync, cpSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  addWebProfileEntries,
  browserTest as test,
  settingsSection,
  openApp,
  patchSettings,
} from '../support/browser.ts';

test('settings sections remain independent of the plugin catalog and release inactive occurrences', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const manifest = join(paths.home, 'profiles', 'web', 'package.json');
      const value = JSON.parse(readFileSync(manifest, 'utf8'));
      value.miniHarness.profile.toggles.push('ui-example');
      writeFileSync(manifest, JSON.stringify(value));
      const folder = join(paths.plugins, 'ui-example');
      mkdirSync(folder);
      writeClientFixture(
        folder,
        `
export const inject = ['miniSlots', 'miniSettings', 'locale'];
import { jsx, jsxs } from 'react/jsx-runtime';
import * as ui from '@catyugu/mini-harness/ui-primitives';
export function apply(ctx) {
  ctx.locale.register('example', {
    en: { open: 'Open example settings', displayName: 'Display name', translate: 'Translate section' },
    zh: { open: '打开示例设置', displayName: '显示名称', translate: '切换语言' },
  });
  ctx.miniSlots.inject('sidebar.actions', () => ctx.miniSlots.register({ name: 'sidebar.actions', id: 'open-example-settings', locale: 'example', inject: () => ({
    open: () => ctx.miniSettings.open('example'),
  }) }, function Open({ open, t }) {
    return jsx(ui.Button, { children: t('open'), onClick: open });
  }));
  const stats = { acquired: 0, released: 0, subscribed: 0 };
  globalThis.__settingsOccurrences = stats;
  const observed = {
    getSnapshot: () => 'Accepted name',
    subscribe() {
      stats.subscribed++; stats.acquired++;
      return () => { stats.subscribed--; stats.released++; };
    },
  };
  const injection = () => ({
      hooks: { observed },
      translate: () => ctx.locale.setLocale('zh'),
      replace: () => {
        const restore = ctx.miniSlots.register({ name: 'settings.section', id: 'example', priority: -1, label: 'Replacement settings', order: 50 }, () =>
          jsx(ui.Button, { onClick: () => restore(), children: 'Restore example page' }));
      },
  });
  function Preferences({ useObserved, close, replace, translate, t }) {
    const accepted = useObserved(value => value);
    return jsxs('div', { children: [
      jsxs('label', { style: { display: 'grid', gap: 8 }, children: [jsx('span', { children: t('displayName') }), jsx(ui.Input, { defaultValue: accepted })] }),
      jsx(ui.Button, { onClick: translate, children: t('translate') }),
      jsx(ui.Button, { onClick: replace, children: 'Replace example page' }),
      jsx(ui.Button, { onClick: close, children: 'Leave example page' }),
    ] });
  }
  ctx.miniSlots.inject('settings.section', () => ctx.miniSlots.register(
    { name: 'settings.section', inject: injection, locale: 'example', id: 'example', label: { en: 'Example settings', zh: '示例设置' }, order: 50 }, Preferences));
}
`,
      );
      installClientFixture(paths, 'ui-example');
      addWebProfileEntries(paths, [
        {
          insert: [
            {
              id: 'ui-example-group',
              name: 'cordis:group',
              group: true,
              config: [{ id: 'ui-example', name: 'ui-example/frontend/browser', runtime: 'browser' }],
            },
          ],
        },
        { id: 'session-helper', disabled: true },
      ]);
    },
  });
  await openApp(page, host);
  const occurrences = () =>
    page.evaluate(() => Reflect.get(globalThis, '__settingsOccurrences') as Record<string, number>);
  await expect.poll(occurrences).toEqual({ acquired: 0, released: 0, subscribed: 0 });
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Theme', exact: true })).toBeVisible();
  await expect.poll(occurrences).toEqual({ acquired: 0, released: 0, subscribed: 0 });
  await settingsSection(page, 'Built-in plugins').click();
  await expect(dialog.locator('[data-plugin-inventory="ui-example-group/ui-example"]')).toHaveCount(0);
  await settingsSection(page, 'Example settings').click();
  const input = dialog.getByRole('textbox', { name: 'Display name' });
  await expect(input).toHaveValue('Accepted name');
  await expect.poll(occurrences).toEqual({ acquired: 1, released: 0, subscribed: 1 });
  await input.fill('Discard this draft');
  await settingsSection(page, 'General').click();
  await expect(input).toHaveCount(0);
  await expect.poll(occurrences).toEqual({ acquired: 1, released: 1, subscribed: 0 });

  await settingsSection(page, 'Example settings').click();
  await expect(input).toHaveValue('Accepted name');
  await input.fill('Keep this draft');
  await dialog.getByRole('button', { name: 'Translate section' }).click();
  await expect(settingsSection(page, '示例设置', '设置分类')).toHaveAttribute('aria-current', 'page');
  await expect(dialog.getByRole('textbox', { name: '显示名称' })).toHaveValue('Keep this draft');
  await expect.poll(occurrences).toEqual({ acquired: 2, released: 1, subscribed: 1 });
  await dialog.getByRole('button', { name: 'Replace example page' }).click();
  await expect(settingsSection(page, 'Replacement settings', '设置分类')).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect.poll(occurrences).toEqual({ acquired: 2, released: 2, subscribed: 0 });
  await dialog.getByRole('button', { name: 'Restore example page' }).click();
  await expect(dialog.getByRole('textbox', { name: '显示名称' })).toHaveValue('Accepted name');
  await expect.poll(occurrences).toEqual({ acquired: 3, released: 2, subscribed: 1 });
  await dialog.getByRole('button', { name: 'Leave example page' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(occurrences).toEqual({ acquired: 3, released: 3, subscribed: 0 });

  await page.getByRole('button', { name: '浏览插件' }).click();
  await page.locator('button[data-plugin-row="ui-example-group/ui-example"]').click();
  await expect(page.getByRole('textbox', { name: '显示名称' })).toHaveCount(0);
  await expect.poll(occurrences).toEqual({ acquired: 3, released: 3, subscribed: 0 });
  await page.getByRole('button', { name: '全部插件', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Ui Example', exact: true });
  await expect(toggle).toBeVisible();
  const openExample = page.getByRole('button', { name: '打开示例设置' });
  await openExample.click();
  const translatedInput = dialog.getByRole('textbox', { name: '显示名称' });
  await expect(translatedInput).toHaveValue('Accepted name');
  await translatedInput.focus();
  const disabled = await page.request.patch(host.url + '/api/settings', {
    headers: { Authorization: 'Bearer ' + host.token },
    data: { patches: [{ id: 'ui-example', disabled: true }] },
  });
  expect(disabled.ok()).toBe(true);
  await expect(settingsSection(page, '示例设置', '设置分类')).toHaveCount(0);
  const general = settingsSection(page, '通用', '设置分类');
  await expect(general).toHaveAttribute('aria-current', 'page');
  await expect(general).toBeFocused();
  await expect.poll(occurrences).toEqual({ acquired: 4, released: 4, subscribed: 0 });
  await dialog.getByRole('button', { name: '关闭设置' }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openExample.click();
  await expect(dialog.getByRole('textbox', { name: '显示名称' })).toHaveValue('Accepted name');
  await expect.poll(occurrences).toEqual({ acquired: 1, released: 0, subscribed: 1 });
});

test('a failed browser plugin reports the saved state and can be retried', async ({ page, launch }) => {
  const { host } = await launch({
    prepare(paths) {
      const manifest = join(paths.home, 'profiles', 'web', 'package.json');
      const value = JSON.parse(readFileSync(manifest, 'utf8'));
      value.miniHarness.profile.toggles.push('retry-ui', 'agent');
      writeFileSync(manifest, JSON.stringify(value));
      const folder = join(paths.plugins, 'retry-ui');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'plugin.mjs'),
        `
import { defineConfig } from '@catyugu/mini-harness/platform/config';
import { readFileSync } from 'node:fs';
export const Config = defineConfig(JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8')));
import { contributeFrontend } from '@catyugu/mini-harness/platform/modules';
export function apply(ctx) { contributeFrontend(ctx, 'browser', 'retry-ui/frontend/browser'); }
`,
      );
      writeFileSync(
        join(folder, 'schema.json'),
        JSON.stringify({
          type: 'object',
          properties: {
            ready: { type: 'boolean', title: 'Ready', default: false, 'x-public': true, 'x-editable': true },
          },
        }),
      );
      writeClientFixture(
        folder,
        `
    import { jsx } from "react/jsx-runtime";
    export const inject = ["miniSlots", "miniConfig"];
export const provide = ["retryFixture"];

    export const apply = (ctx) => {
        const config = ctx.miniConfig.resolve('retry-ui').getSnapshot().config;
        const state = { active: true, label: 'Recovered UI' };
        ctx.effect(() => {
          document.body.dataset.retryEffect = 'mounted';
          return () => {
            state.active = false;
            document.body.dataset.retryEffect = 'released';
          };
        });
        ctx.miniSlots.inject('conversation.composer', () => ctx.miniSlots.register({ name: 'conversation.composer', id: 'retry-ui' }, () => jsx('button', { children: state.label })));
        if (!config.ready) throw new Error('Not ready');
        ctx.provide('retryFixture', state);
      };
    `,
      );
      const dependent = join(paths.plugins, 'retry-dependent');
      mkdirSync(dependent);
      writeClientFixture(
        dependent,
        `
import { jsx } from 'react/jsx-runtime';
import { Button } from '@catyugu/mini-harness/ui-primitives';
export const inject = ['miniSlots', 'retryFixture'];
export function apply(ctx) {
  const source = ctx.retryFixture;
  ctx.miniSlots.inject('sidebar.actions', () => ctx.miniSlots.register({ name: 'sidebar.actions', id: 'retry-dependent' }, () => jsx(Button, { children: 'Depends on ' + source.label })));
  ctx.effect(() => () => {
    document.body.dataset.retryDependent = source.active ? 'released first' : 'released late';
  });
}
`,
      );
      writeFileSync(join(folder, 'browser', 'retry.css'), 'body { --retry-style: mounted; }');
      installClientFixture(paths, 'retry-ui', 'plugin.mjs', ['retry.css']);
      installClientFixture(paths, 'retry-dependent');
      addWebProfileEntries(paths, [
        { insert: [{ id: 'retry-ui', name: 'retry-ui', disabled: true }] },
        { insert: [{ id: 'retry-dependent', name: 'retry-dependent/frontend/browser', runtime: 'browser' }] },
      ]);
    },
  });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Built-in plugins').click();
  const dialog = page.getByRole('dialog');
  const required = dialog.locator('[data-plugin-toggle="agent"]');
  await expect(required).toBeChecked();
  await required.click();
  await expect(page.getByText(/Required service harnessAgent/)).toBeVisible();
  await expect(required).toBeChecked();
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await expect(page.locator('button[data-plugin-row="agent"]')).toBeAttached();
  await expect(page.locator('[data-plugin-toggle="agent"]')).toHaveCount(0);
  const control = page.getByRole('switch', { name: 'Retry Ui' });
  await expect(page.locator('button[data-plugin-row="retry-dependent"]')).toBeAttached();
  await expect(page.locator('[data-plugin-toggle="retry-dependent"]')).toHaveCount(0);
  await expect(control).not.toBeChecked();
  await control.click();
  await expect(page.getByText('Saved on the server. Browser plugins failed: retry-ui')).toBeVisible();
  await expect(control).toBeChecked();
  await expect(
    page.getByRole('button', { name: 'Recovered UI', exact: true, includeHidden: true }),
  ).toHaveCount(0);
  const diagnostic = page.getByRole('button', { name: 'Retry Ui: Failed', exact: true });
  await expect(page.getByText(/Browser setup failed.*Not ready/)).toHaveCount(0);
  const diagnosticBox = (await diagnostic.boundingBox())!;
  expect(diagnosticBox.x + diagnosticBox.width).toBeLessThanOrEqual((await control.boundingBox())!.x);
  await diagnostic.click();
  await expect(page.getByText(/Browser setup failed.*Not ready/)).toBeVisible();
  await expect(control).toBeChecked();
  await expect(page.locator('button[data-plugin-row="retry-ui"]')).toBeVisible();
  await page.screenshot({ path: 'test-results/plugin-diagnostic-after.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByText(/Browser setup failed.*Not ready/)).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-retry-effect', 'released');
  await expect(page.locator('body')).toHaveCSS('--retry-style', '');
  const retry = await fetch(host.url + '/api/settings', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + host.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ patches: [{ id: 'retry-ui', config: { ready: true } }] }),
  });
  expect(retry.status, await retry.text()).toBe(200);
  await page.getByRole('button', { name: 'New conversation' }).click();
  await expect(page.getByRole('button', { name: 'Recovered UI', exact: true })).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-retry-effect', 'mounted');
  await expect(page.locator('body')).toHaveCSS('--retry-style', 'mounted');
  const dependent = page.getByRole('button', { name: 'Depends on Recovered UI' });
  await expect(dependent).toBeVisible();
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await control.click();
  await expect(control).not.toBeChecked();
  await expect(dependent).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-retry-dependent', 'released first');
  await expect(page.locator('body')).toHaveCSS('--retry-style', '');
});

test('unmounting browser plugins releases pages and restores replaced slot contributions', async ({
  page,
  launch,
}) => {
  const { host, paths } = await launch({
    async prepare(paths) {
      const folder = join(paths.plugins, 'replace-new');
      mkdirSync(folder);
      writeClientFixture(
        folder,
        `
import { useEffect } from 'react';
import { jsx } from 'react/jsx-runtime';
import { Button } from '@catyugu/mini-harness/ui-primitives';
export const inject = ['miniSlots'];
export function apply(ctx) {
  ctx.miniSlots.inject('sidebar.primary', () => ctx.miniSlots.register({ name: 'sidebar.primary', id: 'new-conversation', priority: -1 }, function Replacement({ signal }) {
    useEffect(() => {
      const controller = new AbortController();
      window.addEventListener('slot-test', () => {
        document.body.dataset.slotEvents = String(Number(document.body.dataset.slotEvents ?? 0) + 1);
      }, { signal: AbortSignal.any([signal, controller.signal]) });
      return () => {
        controller.abort();
        document.body.dataset.slotDisposed = 'yes';
      };
    }, [signal]);
    return jsx(Button, { variant: 'ghost', children: 'Replacement conversation' });
  }));
}
`,
      );
      cpSync(resolve('dist/docs/examples/browser-panel/src'), join(paths.plugins, 'browser-panel', 'dist'), {
        recursive: true,
      });
      installClientFixture(paths, 'replace-new');
      const root = resolve('docs/examples/browser-panel');
      await build(
        mergeConfig(browserLibrary({ browser: resolve(root, 'src/web.tsx') }), {
          configFile: false,
          root,
          build: {
            outDir: join(paths.plugins, 'browser-panel', 'dist/browser'),
            emptyOutDir: true,
            rollupOptions: { external: (id: string) => /^(?:@catyugu\/mini-harness|react)(?:\/|$)/.test(id) },
          },
        }),
      );
      installClientFixture(paths, 'browser-panel', 'dist/plugin.js', [], 'dist/browser');
    },
  });
  await openApp(page, host);
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeVisible();
  addWebProfileEntries(paths, [
    { insert: [{ id: 'replace-new', name: 'replace-new/frontend/browser', runtime: 'browser' }] },
    {
      insert: [
        {
          id: 'browser-panel',
          name: 'browser-panel',
          config: { replaceComposer: true },
        },
      ],
    },
  ]);
  await expect(page.getByRole('button', { name: 'Replacement conversation' })).toBeVisible({
    timeout: 15000,
  });
  const replacement = page.getByRole('textbox', { name: 'Replacement message' });
  const native = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(native).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toHaveCount(0);
  await replacement.fill('Hello from replacement');
  await page.getByRole('button', { name: 'Send replacement message' }).click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response');
  await expect(replacement).toHaveValue('');
  await replacement.fill('Keep this draft on unmount');
  await page.getByLabel('Replacement attachments').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Kept attachment'),
  });
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('slot-test')));
  await expect(page.locator('body')).toHaveAttribute('data-slot-events', '1');

  await page.getByRole('button', { name: 'Example panel', exact: true }).click();
  await expect(page.getByText('Example panel is ready.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Example preview' })).toBeVisible();
  addWebProfileEntries(paths, [
    { id: 'replace-new', disabled: true },
    { id: 'browser-panel', disabled: true },
  ]);
  await expect(page.getByRole('dialog', { name: 'Example preview' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Example panel', exact: true })).toHaveCount(0);
  await expect(page.getByText('Example panel is ready.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replacement conversation' })).toHaveCount(0);
  await expect(replacement).toHaveCount(0);
  await expect(native).toHaveText('Keep this draft on unmount');
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  await expect(page.locator('[data-message-role=user]')).toHaveText('Hello from replacement');
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-slot-disposed', 'yes');
  await page.evaluate(() => window.dispatchEvent(new Event('slot-test')));
  await expect(page.locator('body')).toHaveAttribute('data-slot-events', '1');
});

test('independent frontend waits for its native service and accepts a replacement provider', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'alternate-files');
      mkdirSync(folder);
      writeClientFixture(
        folder,
        `
import { filesRemote } from '@catyugu/mini-harness/files';
import { jsx } from 'react/jsx-runtime';
import { workspaceRemote } from '@catyugu/mini-harness/workspaces';
export const inject = { 'remote.files': filesRemote, 'remote.workspaces': workspaceRemote, miniSlots: null };
export async function apply(ctx) {
  const files = ctx['remote.files'];
  const [workspace] = await ctx['remote.workspaces'].list({});
  const read = () => files.tree({ id: workspace.id });
  await read();
  window.routeFixtureRead = read;
  ctx.miniSlots.inject('sidebar.footer', () => ctx.miniSlots.register({ name: 'sidebar.footer', id: 'route-fixture' }, () => jsx('button', { children: 'Route fixture' })));
  ctx.effect(() => () => { document.body.dataset.routesDisposed = 'yes'; });
}
`,
      );
      writeFileSync(
        join(folder, 'plugin.js'),
        `
import { filesRemote } from '@catyugu/mini-harness/files';
export const inject = ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'];
export function apply(ctx) {
  const { harnessRoutes: routes, harnessFiles: files, harnessWorkspaces: workspaces } = ctx;
  routes.expose(filesRemote, {
    tree: async ({ id, sessionId, path = '.' }, { signal }) =>
      files.tree(await workspaces.files(id, sessionId ?? null, signal), path),
    search: async ({ id, sessionId, q = '' }, { signal }) =>
      files.search(await workspaces.files(id, sessionId ?? null, signal), q, signal),
  });
}
`,
      );
      installClientFixture(paths, 'alternate-files');
      addWebProfileEntries(paths, [
        {
          insert: [
            { id: 'alternate-files', name: 'alternate-files', disabled: true },
            {
              id: 'route-fixture',
              name: 'alternate-files/frontend/browser',
              runtime: 'browser',
            },
          ],
        },
      ]);
    },
  });
  await openApp(page, host);
  const button = page.getByRole('button', { name: 'Route fixture', exact: true });
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(button).toBeVisible();
  await draft.fill('Draft survives route changes');
  await page.evaluate(() => {
    Reflect.set(window, 'retiredFixtureRead', Reflect.get(window, 'routeFixtureRead'));
  });
  await patchSettings(host, [{ id: 'files-web', disabled: true }]);
  await expect(button).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-routes-disposed', 'yes');
  await patchSettings(host, [{ id: 'alternate-files', disabled: false }]);
  await expect(button).toBeVisible();
  {
    const rejected = await page.evaluate(async () => {
      try {
        await Reflect.get(window, 'retiredFixtureRead')();
        return false;
      } catch {
        return true;
      }
    });
    expect(rejected).toBe(true);
  }
  await patchSettings(host, [{ id: 'alternate-files', disabled: true }]);
  await expect(button).toHaveCount(0);
  await patchSettings(host, [{ id: 'files-web', disabled: false }]);
  await expect(button).toBeVisible();
  await expect(draft).toHaveText('Draft survives route changes');
});
