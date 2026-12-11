import { installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { writeJson } from '@mini-harness/platform/json';
import {
  addWebProfileEntries,
  browserTest as test,
  settingsSection,
  openApp,
  patchSettings,
} from '../support/browser.ts';

function installHostFixture(paths: { home: string; plugins: string }) {
  const name = '@fixture/host-kit';
  const folder = join(paths.plugins, name);
  mkdirSync(folder, { recursive: true });
  buildSync({
    entryPoints: ['packages/client/ui-layout/tests/semantics.fixture.tsx'],
    outfile: join(folder, 'web.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    external: ['mini-harness/*', 'react', 'react/*'],
    alias: {
      '@mini-harness/ui-components': 'mini-harness/ui-components',
      '@mini-harness/ui-runtime/observable': 'mini-harness/ui-runtime/observable',
    },
  });
  buildSync({
    stdin: {
      contents:
        'export { companion as apply, inject } from "./packages/client/ui-layout/tests/semantics.fixture.tsx";',
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    outfile: join(folder, 'companion.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    external: ['mini-harness/*', 'react', 'react/*'],
    alias: {
      '@mini-harness/ui-components': 'mini-harness/ui-components',
      '@mini-harness/ui-runtime/observable': 'mini-harness/ui-runtime/observable',
    },
  });
  installClientFixture(paths, name);
  const descriptor = {
    name,
    version: '1.2.3',
    type: 'module',
    exports: {
      './a': './plugin.js',
      './a/client': './web.js',
      './b': './plugin.js',
      './b/client': './companion.js',
    },
  };
  for (const base of [folder, join(paths.home, 'profiles/web/node_modules', name)])
    writeJson(join(base, 'package.json'), descriptor);
  addWebProfileEntries(paths, [
    {
      insert: [
        { id: 'host-fixture', name: name + '/a' },
        { id: 'host-companion', name: name + '/b' },
      ],
    },
  ]);
}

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
  ctx.miniSlots.register('sidebar.footer.action', ctx.miniSlots.bind(() => ({
    open: () => ctx.miniSettings.open('example'),
  }), 'example')(function Open({ open, t }) {
    return jsx(ui.Button, { children: t('open'), onClick: open });
  }),{id:'example.open'});
  ctx.miniSlots.register('settings.section', ctx.miniSlots.bind(() => ({
    translate: () => ctx.locale.setLocale('zh'),
  }), 'example')(function Preferences({ translate, t }) {
    return jsxs('div', { children: [
      jsxs('label', { className: 'ui-field', children: [jsx('span', { children: t('displayName') }), jsx('input', { 'data-example-name': '' })] }),
      jsx(ui.Button, { onClick: translate, children: t('translate') }),
    ] });
  }), {id:'example',metadata:{title:{en:'Example settings',zh:'示例设置'}}});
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
        ctx.miniSlots.register('conversation.composer', () => jsx('button', { children: state.label }),{id:'retry-fixture',priority:1000,select:()=>true});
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
  ctx.miniSlots.register('sidebar.footer.action', () => jsx(Button, { children: 'Depends on ' + source.label }),{id:'retry-dependent'});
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
  ctx.miniSlots.register('sidebar.session', function Replacement({ signal }) {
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
  }, {priority:1});
  let replacements=[];
  function restore(){for(const release of replacements.splice(0))release();}
  function replace(){
    restore();
    for(const [name,options] of [['sidebar',{}],['main',{key:'conversation'}],['rightbar',{}]]){
      replacements.push(ctx.miniSlots.register(name,function WholeRegion({signal}){
        useEffect(()=>()=>{document.body.dataset.regionDisposed=String(Number(document.body.dataset.regionDisposed??0)+1);},[signal]);
        return jsx('p',{children:'Replacement '+name});
      },{...options,priority:100}));
    }
  }
  ctx.miniSlots.register('shell.leading',function RegionControls(){return jsx('div',{children:[jsx(Button,{onClick:replace,children:'Replace complete panels'},'replace'),jsx(Button,{onClick:restore,children:'Restore complete panels'},'restore')]});},{priority:10});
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
  await page.getByRole('button', { name: 'Open workspace panel' }).click();
  await page.getByRole('button', { name: 'Replace complete panels' }).click();
  for (const name of ['sidebar', 'main', 'rightbar'])
    await expect(page.getByText('Replacement ' + name, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Restore complete panels' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-region-disposed', '3');
  await expect(page.getByRole('button', { name: 'Replacement conversation' })).toBeVisible();
  await page.locator('#inspectorClose').click();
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

test('native hosts retain real owners across replacement, controlled flows and record navigation', async ({
  page,
  launch,
}) => {
  let secondPath = '';
  const { host } = await launch({
    prepare(paths, root) {
      installHostFixture(paths);
      secondPath = join(root, 'second-workspace');
      mkdirSync(secondPath);
    },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  const headers = { Authorization: 'Bearer ' + host.token };
  const workspaces = await (await page.request.get(host.url + '/api/workspaces', { headers })).json();
  const first = workspaces[0] as { id: string; name: string };
  const created = await page.request.post(host.url + '/api/workspaces', {
    headers,
    data: { path: secondPath, name: 'Second host workspace' },
  });
  expect(created.ok()).toBe(true);
  const second = (await created.json()) as { id: string };
  await expect(page.getByRole('button', { name: 'Second host workspace', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Host contracts', exact: true }).click();
  const original = await page.evaluate(() => window.hostSemantics.selection());
  await page.getByRole('button', { name: 'Controlled workspace' }).click();
  await page.getByRole('menuitemradio', { name: 'Second host workspace' }).click();
  await expect(page.getByLabel('Controlled selection')).toHaveText(second.id);
  expect(await page.evaluate(() => window.hostSemantics.selection())).toBe(original);

  await page.getByRole('button', { name: 'Foreign directory' }).click();
  await expect(page.getByRole('dialog', { name: 'Choose directory' })).toBeVisible();
  await page.evaluate(() => window.hostSemantics.replaceDirectorySource());
  await expect(page.getByRole('button', { name: 'Foreign B' })).toBeVisible();
  await page.evaluate(() => window.hostSemantics.resolveOldDirectory());
  expect(await page.evaluate(() => window.hostSemantics.stats().directoryAborted)).toBe(1);
  await expect(page.getByRole('button', { name: 'Stale A' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Created');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Absolute directory path' })).toHaveValue(
    '/foreign/Created',
  );
  await page.getByRole('button', { name: 'Open directory' }).click();
  await expect(page.getByLabel('Directory choice')).toHaveText('/foreign/Created');
  await page.getByRole('button', { name: 'Native directory' }).click();
  expect(await page.evaluate(() => window.hostSemantics.native().started)).toBe(0);
  await page.evaluate(() => window.hostSemantics.releaseNative());
  await expect.poll(() => page.evaluate(() => window.hostSemantics.native().started)).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.hostSemantics.cancelNative());
  await expect.poll(() => page.evaluate(() => window.hostSemantics.native().aborted)).toBe(1);
  expect(await page.evaluate(() => window.hostSemantics.native().picked)).toBe('');

  expect(await page.evaluate(() => window.hostSemantics.notice('held', 'First controlled notice'))).toBe(
    true,
  );
  await expect(page.getByRole('region', { name: 'Held notice' })).toBeVisible();
  expect(await page.evaluate(() => window.hostSemantics.notice('declined', 'Blocked replacement'))).toBe(
    false,
  );
  await page.getByRole('button', { name: 'Release notice' }).click();
  expect(await page.evaluate(() => window.hostSemantics.notice('declined', 'Fallback notice'))).toBe(true);
  await page.evaluate(() => window.hostSemantics.dismissOldNotice());
  const fallback = page.getByRole('alert').filter({ hasText: 'Fallback notice' });
  await expect(fallback).toBeVisible();
  await fallback.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(fallback).toHaveCount(0);
  await page.evaluate(() => window.hostSemantics.workspaceNotice());
  await expect(page.getByRole('status').filter({ hasText: 'Created ' + first.name })).toHaveAttribute(
    'data-tone',
    'success',
  );
  await page.getByRole('button', { name: 'Acknowledge workspace' }).click();
  await expect(page.getByRole('button', { name: 'Acknowledge workspace' })).toHaveCount(0);

  await page.evaluate((id) => {
    window.hostSemantics.select(id);
    window.hostSemantics.open(id, 'same', 'first');
  }, first.id);
  const body = page.locator('[data-record]');
  await expect(body).toHaveText('first');
  const recordId = (await page.evaluate(() => window.hostSemantics.records()))[0]!.id;
  await page.evaluate((id) => window.hostSemantics.open(id, 'same', 'second'), first.id);
  await expect(body).toHaveText('second');
  await expect(body).toHaveAttribute('data-record', recordId);
  await expect(body).toHaveAttribute('data-revision', '2');
  await page.evaluate((id) => window.hostSemantics.refreshOrigin(id), recordId);
  expect(await page.evaluate(() => window.hostSemantics.stats().refreshes)).toBe(1);
  await page.locator('#inspectorHome').click();
  await expect(page.locator('[data-guide]')).toHaveCount(2);
  await expect(page.locator('[data-guide="first"]')).toHaveAttribute('data-kind', 'fixture.record');
  await page.evaluate(() => window.hostSemantics.guideRenderer(false));
  const panel = page.getByRole('complementary', { name: 'Workspace panel' });
  await expect(panel.getByRole('button', { name: 'Guide first Open first' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Guide second Open second' })).toBeVisible();
  await page.evaluate(
    ({ second, recordId }) => {
      window.hostSemantics.select(second);
      window.hostSemantics.open(second, 'current', 'other workspace');
      window.hostSemantics.openFromOrigin(recordId);
      window.hostSemantics.closeOrigin(recordId);
    },
    { second: second.id, recordId },
  );
  await expect(body).toHaveText('other workspace');
  expect(
    (await page.evaluate(() => window.hostSemantics.records())).find((record) => record.id === recordId)
      ?.aborted,
  ).toBe(true);
  await page.evaluate((id) => window.hostSemantics.select(id), first.id);
  await expect(body).toHaveText('From origin');
  const retained = (await page.evaluate(() => window.hostSemantics.records())).find(
    (record) => record.data === 'From origin',
  )!;
  await page.evaluate((id) => window.hostSemantics.retainOrigin(id), retained.id);
  await page.evaluate((id) => window.hostSemantics.select(id), second.id);
  await expect(page.locator('[data-retained-session="' + first.id + '"]')).toHaveCount(1);
  await expect(page.locator('[data-retained-session="' + first.id + '"]')).toBeHidden();
  expect(
    (await page.evaluate(() => window.hostSemantics.records())).find((record) => record.id === retained.id)
      ?.aborted,
  ).toBe(false);
  await page.evaluate(() => window.hostSemantics.releaseRetention());
  await expect(page.locator('[data-retained-session]')).toHaveCount(0);

  await page.evaluate(() => window.hostSemantics.empty('rightbar', true));
  await expect(page.locator('#inspector')).toBeHidden();
  await expect(page.getByRole('separator', { name: 'Resize workspace panel' })).toBeHidden();
  await page.evaluate(() => window.hostSemantics.empty('rightbar', false));
  await expect(page.locator('#inspector')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('dialog', { name: 'Workspace panel' })).toBeVisible();
  await page.evaluate(() => window.hostSemantics.empty('rightbar', true));
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  const openPanel = page.getByRole('button', { name: 'Open workspace panel' });
  await expect(openPanel).toBeFocused();
  await openPanel.click();
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await page.evaluate(() => window.hostSemantics.empty('rightbar', false));
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('dialog', { name: 'Conversations' })).toBeVisible();
  await page.evaluate(() => window.hostSemantics.empty('sidebar', true));
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  const navigation = page.getByRole('button', { name: 'Toggle navigation' });
  await expect(navigation).toBeFocused();
  await navigation.click();
  await expect(page.locator('main')).not.toHaveAttribute('inert');
  await page.evaluate(() => window.hostSemantics.empty('sidebar', false));
});

test('plugin catalogue resolves package exports, section fallback and confirmed provider operations', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      installHostFixture(paths);
      addWebProfileEntries(paths, [{ id: 'conversation', disabled: true }]);
    },
  });
  await openApp(page, host);
  await expect.poll(() => page.evaluate(() => window.hostSemantics?.page())).not.toBeUndefined();
  expect(await page.evaluate(() => window.hostSemantics.page())).not.toBe('conversation');
  await patchSettings(host, [{ id: 'conversation', disabled: false }]);
  await expect.poll(() => page.evaluate(() => window.hostSemantics.page())).toBe('conversation');
  await patchSettings(host, [{ id: 'conversation', disabled: true }]);
  await expect.poll(() => page.evaluate(() => window.hostSemantics.page())).not.toBe('conversation');
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  await patchSettings(host, [{ id: 'conversation', disabled: false }]);
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.hostSemantics.page())).toBe('plugins');
  const response = await page.request.get(host.url + '/api/plugins', {
    headers: { Authorization: 'Bearer ' + host.token },
  });
  const inventory: { id: string; packageName?: string; version?: string }[] = await response.json();
  for (const id of ['host-fixture', 'host-companion'])
    expect(inventory.find((entry) => entry.id === id)).toMatchObject({
      packageName: '@fixture/host-kit',
      version: '1.2.3',
    });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'General').click();
  await expect(page.getByRole('heading', { name: 'Caller group title' })).toBeVisible();
  await expect(page.getByText('General group body')).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Browse plugins' }).click();
  const catalog = page.getByRole('region', { name: 'Plugin catalog' });
  await expect(catalog.getByRole('button', { name: '@fixture/host-kit', exact: true })).toHaveCount(1);
  await catalog.locator('[data-plugin-row="host-fixture"]').click();
  await expect(page.getByText('Section-only primary settings')).toBeVisible();
  await expect(page.getByText('Section-only companion settings')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close fixture settings' }).click();
  await catalog.getByRole('button', { name: '@fixture/host-kit', exact: true }).click();
  await expect(page.getByText('Section-only primary settings')).toBeVisible();
  await expect(page.getByText('Section-only companion settings')).toBeVisible();
  await page.getByRole('button', { name: 'Close companion settings' }).click();
  await page.getByRole('tab', { name: 'Fixture registry' }).click();
  await page.getByRole('button', { name: 'Open host package' }).click();
  await expect(page.getByText('Section-only companion settings')).toBeVisible();
  await page.getByRole('button', { name: 'Close fixture settings' }).click();
  await expect(page.getByRole('region', { name: 'Fixture registry' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request install' })).toBeDisabled();
  await page.evaluate(() => window.hostSemantics.provideOperations(true));
  await expect(page.getByRole('button', { name: 'Request install' })).toBeEnabled();
  await page.getByRole('button', { name: 'Request install' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Install plugin' });
  await expect(confirmation.getByText('@fixture/new@1.0.0')).toBeVisible();
  expect(await page.evaluate(() => window.hostSemantics.stats().operations)).toBe(0);
  await confirmation.getByRole('button', { name: 'Install plugin', exact: true }).click();
  await expect(confirmation.getByText('Resolved package')).toBeVisible();
  await expect(confirmation.getByRole('progressbar')).toBeVisible();
  expect(await page.evaluate(() => window.hostSemantics.stats().operations)).toBe(1);
  await page.evaluate(() => window.hostSemantics.finishOperation());
  await expect(confirmation.getByText('Package operation completed.')).toBeVisible();
  await confirmation.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Request update' }).click();
  const updating = page.getByRole('dialog', { name: 'Update plugin' });
  await updating.getByRole('button', { name: 'Update plugin', exact: true }).click();
  await expect(updating.getByText('Resolved package')).toBeVisible();
  await page.evaluate(() => window.hostSemantics.provideOperations(false));
  await expect(updating.getByRole('alert')).toHaveText('This package operation is no longer available.');
  expect(await page.evaluate(() => window.hostSemantics.stats().operationAborted)).toBe(1);
  await updating.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Request update' })).toBeDisabled();
  await page.getByRole('button', { name: 'Registry details' }).click();
  await expect(page.getByText('Registry page details')).toBeVisible();
  await page.evaluate(() => window.hostSemantics.replacePluginTab());
  await expect(page.getByText('Registry page details')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Installed', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
