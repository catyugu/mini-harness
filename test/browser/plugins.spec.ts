import { installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import { addWebProfileEntries, browserTest as test, settingsSection, openApp } from '../support/browser.ts';

test('plugin settings keep their identity when renamed and disappear on disable', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'ui-example');
      mkdirSync(folder);
      writeJson(join(folder, 'plugin.json'), {});
      writeFileSync(
        join(folder, 'web.js'),
        `
export const inject = ['miniSlots', 'miniSettings', 'locale'];
import { jsx, jsxs } from 'react/jsx-runtime';
import * as ui from 'mini-harness/ui-components';
export function apply(ctx) {
  ctx.locale.register('example', {
    en: { open: 'Open example settings', displayName: 'Display name', translate: 'Translate section' },
    zh: { open: '打开示例设置', displayName: '显示名称', translate: '切换语言' },
  });
  ctx.miniSettings.registerSection({ id: 'example', title: { en: 'Example settings', zh: '示例设置' } });
  ctx.miniSlots.register('sidebar.actions', ctx.miniSlots.bind(() => ({
    open: () => ctx.miniSettings.open('example'),
  }), function Open({ open, t }) {
    return jsx(ui.Button, { children: t('open'), onClick: open });
  }, 'example'));
  ctx.miniSlots.register('settings.section.example', ctx.miniSlots.bind(() => ({
    translate: () => ctx.locale.setLocale('zh'),
  }), function Preferences({ translate, t }) {
    return jsxs('div', { children: [
      jsxs('label', { className: 'ui-field', children: [jsx('span', { children: t('displayName') }), jsx('input', { 'data-example-name': '' })] }),
      jsx(ui.Button, { onClick: translate, children: t('translate') }),
    ] });
  }, 'example'), { key: 'preferences' });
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
              config: [{ id: 'ui-example', name: 'ui-example' }],
            },
          ],
        },
        { id: 'session-helper', disabled: true },
      ]);
    },
  });
  await openApp(page, host);
  const response = await page.request.get(host.url + '/api/plugins', {
    headers: { Authorization: 'Bearer ' + host.token },
  });
  expect(response.ok()).toBe(true);
  type Text = string | { en: string; zh?: string };
  const plugins: { id: string; title: Text; description: Text; external: boolean; state: string }[] =
    await response.json();
  const catalog = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const english = (value: Text | undefined) => (typeof value === 'string' ? value : value?.en);
  expect(english(catalog.get('conversation')?.description)).toBe(
    'Display the selected conversation and its controls',
  );
  expect(english(catalog.get('conversation-services')?.description)).toBe(
    'Expose conversation history, state and updates to the browser.',
  );
  expect(english(catalog.get('default-conversation-title')?.title)).toBe('Conversation Titles');
  expect(english(catalog.get('conversation-title')?.title)).toBe('AI Conversation Titles');
  expect(english(catalog.get('session-helper')?.description)).toBe(
    'Copy messages, revise input and fork conversation history',
  );
  expect(catalog.get('session-helper')?.state).toBe('disabled');
  expect(catalog.get('ui-example-group/ui-example')).toMatchObject({ title: 'Ui Example', description: '' });
  for (const plugin of plugins.filter(({ external }) => !external))
    expect(english(plugin.description)).not.toMatch(/^\s*$|^mini-harness\//);

  const entry = page.getByRole('button', { name: 'Open example settings' });
  await entry.click();
  const input = page.getByRole('textbox', { name: 'Display name' });
  await input.fill('Keep this draft');
  await page.getByRole('button', { name: 'Translate section' }).click();
  await expect(settingsSection(page, '示例设置', '设置分类')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: '显示名称' })).toHaveValue('Keep this draft');
  await page.getByRole('button', { name: '关闭设置' }).click();
  await page.getByRole('button', { name: '浏览插件' }).click();
  await page.getByRole('switch', { name: 'Ui Example', exact: true }).uncheck();
  await expect(page.getByRole('button', { name: '打开示例设置' })).toHaveCount(0);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(settingsSection(page, '示例设置', '设置分类')).toHaveCount(0);
});

test('a failed browser plugin reports the saved state and can be retried', async ({ page, launch }) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'retry-ui');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'plugin.mjs'),
        `
import { defineConfig } from 'mini-harness/configuration';
import { readFileSync } from 'node:fs';
export const Config = defineConfig(JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8')));
export function apply() {}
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
      writeJson(join(folder, 'plugin.json'), {});
      writeFileSync(
        join(folder, 'web.js'),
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
        ctx.miniSlots.register('conversation.composer', () => jsx('button', { children: state.label }));
        if (!config.ready) throw new Error('Not ready');
        ctx.provide('retryFixture', state);
      };
    `,
      );
      const dependent = join(paths.plugins, 'retry-dependent');
      mkdirSync(dependent);
      writeJson(join(dependent, 'plugin.json'), {});
      writeFileSync(
        join(dependent, 'web.js'),
        `
import { jsx } from 'react/jsx-runtime';
import { Button } from 'mini-harness/ui-components';
export const inject = ['miniSlots', 'retryFixture'];
export function apply(ctx) {
  const source = ctx.retryFixture;
  ctx.miniSlots.register('sidebar.actions', () => jsx(Button, { children: 'Depends on ' + source.label }));
  ctx.effect(() => () => {
    document.body.dataset.retryDependent = source.active ? 'released first' : 'released late';
  });
}
`,
      );
      installClientFixture(paths, 'retry-ui', 'plugin.mjs');
      installClientFixture(paths, 'retry-dependent');
      addWebProfileEntries(paths, [
        { insert: [{ id: 'retry-ui', name: 'retry-ui', disabled: true }] },
        { insert: [{ id: 'retry-dependent', name: 'retry-dependent' }] },
      ]);
    },
  });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  const control = page.getByRole('switch', { name: 'Retry Ui' });
  await control.check();
  await expect(page.getByText('Saved on the server. Browser plugins failed: retry-ui')).toBeVisible();
  await expect(control).toBeChecked();
  await expect(
    page.getByRole('button', { name: 'Recovered UI', exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/Browser setup failed.*Not ready/)).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-retry-effect', 'released');
  const retry = await fetch(host.url + '/api/settings', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + host.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ patches: [{ id: 'retry-ui', config: { ready: true } }] }),
  });
  expect(retry.status, await retry.text()).toBe(200);
  await page.getByRole('button', { name: 'New conversation' }).click();
  await expect(page.getByRole('button', { name: 'Recovered UI', exact: true })).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-retry-effect', 'mounted');
  const dependent = page.getByRole('button', { name: 'Depends on Recovered UI' });
  await expect(dependent).toBeVisible();
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await control.uncheck();
  await expect(dependent).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-retry-dependent', 'released first');
});

test('unmounting browser plugins releases pages and restores replaced slot contributions', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'replace-new');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import { useEffect } from 'react';
import { jsx } from 'react/jsx-runtime';
import { Button } from 'mini-harness/ui-components';
export const inject = ['miniSlots'];
export function apply(ctx) {
  ctx.miniSlots.register('sidebar.primary', function Replacement({ signal }) {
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
    return jsx(Button, { variant: 'quiet', children: 'Replacement conversation' });
  }, { key: 'new-conversation', priority: -1 });
}
`,
      );
      cpSync(resolve('dist/docs/examples/browser-panel'), join(paths.plugins, 'browser-panel'), {
        recursive: true,
      });
      installClientFixture(paths, 'replace-new');
      installClientFixture(paths, 'browser-panel');
      addWebProfileEntries(paths, [
        { insert: [{ id: 'replace-new', name: 'replace-new' }] },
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
    },
  });
  await openApp(page, host);
  await expect(page.getByRole('button', { name: 'Replacement conversation' })).toBeVisible();
  const replacement = page.getByRole('textbox', { name: 'Replacement message' });
  const native = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(native).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toHaveCount(0);
  await replacement.fill('Hello from replacement');
  await page.getByRole('button', { name: 'Send replacement message' }).click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');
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
  const settings = await fetch(host.url + '/api/settings', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + host.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      patches: [
        { id: 'replace-new', disabled: true },
        { id: 'browser-panel', disabled: true },
      ],
    }),
  });
  expect(settings.status).toBe(200);
  await expect(page.getByRole('dialog', { name: 'Example preview' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Example panel', exact: true })).toHaveCount(0);
  await expect(page.getByText('Example panel is ready.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replacement conversation' })).toHaveCount(0);
  await expect(replacement).toHaveCount(0);
  await expect(native).toHaveText('Keep this draft on unmount');
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  await expect(page.locator('.message.user')).toHaveText('Hello from replacement');
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-slot-disposed', 'yes');
  await page.evaluate(() => window.dispatchEvent(new Event('slot-test')));
  await expect(page.locator('body')).toHaveAttribute('data-slot-events', '1');
});

test('the plugins page keeps its selected plugin and draft while hidden', async ({ page, launch }) => {
  const { host } = await launch();
  await openApp(page, host);
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const editor = page.locator('#promptEditor');
  await prompt.fill('First conversation');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response');
  await prompt.fill('Composer draft across pages');
  const browse = page.getByRole('button', { name: 'Browse plugins', exact: true });
  await browse.click();
  await page.locator('button[data-plugin-row="agent"]').click();
  const turns = page.locator('input[name="maxTurns"]');
  await expect(turns).toBeVisible();
  await turns.fill('25');
  await expect(page.locator('.conversation')).toHaveCount(1);
  await expect(page.locator('.conversation')).toBeHidden();
  await expect(editor).toHaveText('Composer draft across pages');
  await page
    .getByRole('navigation', { name: 'Conversation tree' })
    .getByRole('button', { name: 'First conversation', exact: true })
    .click();
  await expect(page.locator('.conversation')).toBeVisible();
  await expect(page.locator('#pluginCatalog')).toHaveCount(1);
  await expect(page.locator('#pluginCatalog')).toBeHidden();
  await expect(prompt).toHaveText('Composer draft across pages');
  await browse.click();
  await expect(page.getByRole('button', { name: 'All plugins', exact: true })).toBeVisible();
  await expect(turns).toHaveValue('25');
  await expect(page.locator('.catalog-status')).toHaveText('');
});
