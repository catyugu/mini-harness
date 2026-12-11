import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installClientFixture } from '../support/plugin-fixture.ts';
import { addWebProfileEntries, browserTest as test, openApp, patchSettings } from '../support/browser.ts';

const desk = `
import { useEffect, useRef, useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import { Button, Icon, PanelHeader } from 'mini-harness/ui-components';
export const inject = ['miniSlots', 'miniSessions', 'miniWorkspaces', 'miniComposer', 'miniSettings', 'locale'];
export function apply(ctx) {
  const factories = Object.fromEntries([
    'contextMenu.button', 'connector.account', 'settings.remoteConnection', 'connectors.content',
    'conversation.session.panel', 'deliverables.file', 'forge.review', 'sidechat.content', 'tool.cordis.run',
  ].map(name => [name, ctx.miniSlots.factory(name)]));
  const Menu = factories['contextMenu.button'];
  const Account = factories['connector.account'];
  const Panel = factories['conversation.session.panel'];
  const File = factories['deliverables.file'];
  const Review = factories['forge.review'];
  const Sidechat = factories['sidechat.content'];
  const Run = factories['tool.cordis.run'];
  function SessionReview({ sessionId, workspaceId, label, append }) {
    const scope = { kind: 'session', sessionId };
    const [selection, onSelect] = useState(null);
    const [receipt, setReceipt] = useState('');
    const [account, setAccount] = useState('Disconnected');
    const [changed, setChanged] = useState(false);
    const [source, setSource] = useState({kind:'local'});
    const comment = useRef();
    const pending = useRef();
    useEffect(() => () => { pending.current?.(); comment.current?.(); }, []);
    const action = async (kind, application) => {
      setReceipt(label + ':' + kind + ':' + (application ?? 'default'));
      return { kind: kind === 'open' ? 'opened' : 'revealed' };
    };
    const file = { path: label + (changed ? '.next' : '') + '.ts', status: 'modified', digest: label,
      lines: [{ side: 'R', line: 1, code: 'export const review = true;', change: 'added' }] };
    return jsxs('section', { 'aria-label': label + ' review', 'data-review-session': sessionId,
      style: { display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }, children: [
      jsx(PanelHeader, { title: label + ' review' }),
      jsx(Panel, { scope, activities: [{ id: 'review-checks', title: 'Checks', count: 2 }, { id: 'review-jobs', title: 'Jobs', count: 1 }],
        environment: Array.from({ length: 7 }, (_, index) => ({ id: String(index), label: 'Environment ' + index, value: label + ' value ' + index })),
        presentation: 'docked', dismissOverlay() {} }),
      jsx(Menu, { label: label + ' context menu', target: { kind: 'file', value: { workspaceId, sessionId, path: file.path } },
        actions: [{ id: 'disabled', label: 'Unavailable action', disabled: true, run() {} },
          { id: 'open', label: 'Open captured file', icon: { key: 'review-file', fallback: 'file' }, run: () => action('open') },
          { id: 'slow', label: 'Slow captured action', run: () => new Promise(resolve => { pending.current = resolve; }) }] }),
      jsx(Button, { onClick: () => setChanged(!changed), children: label + ' advance file target' }),
      jsx(Button, { onClick: () => { pending.current?.(); pending.current = undefined; }, children: label + ' finish file action' }),
      jsx(Account, { account: { id: label, label: label + ' connector', status: account, state: 'off' }, presentation: 'section',
        actions: [{ id: 'connect', label: 'Connect ' + label, icon: { key: 'connect', fallback: 'plugin' }, run: async () => setAccount('Connected') }] }),
      jsx(File, { scope, path: file.path, presentation: 'delivery', actionUrl: 'review-desk:' + sessionId + ':delivery', available: true, pending: false, onAction: action }),
      jsx(File, { scope, path: file.path, presentation: 'review', actionUrl: 'review-desk:' + sessionId + ':review', available: true, pending: false, onAction: action }),
      jsx('output', { 'aria-label': label + ' file receipt', children: receipt }),
      jsx(Button,{onClick:()=>setSource({kind:'change',url:'https://review.example/replacement'}),children:label+' replace review source'}),
      jsx(Button,{onClick:()=>comment.current?.(),children:label+' finish old comment'}),
      jsx(Review, { scope, workspaceId, headline: label + ' change request', onWorkspaceSelected() {}, source, files: [file],
        annotations: { [file.path]: [
          { key: 'line', source: 'review-notes', place: { side: 'R', startLine: 1, endLine: 1 }, version: 1, digest: label },
          { key: 'file', source: 'review-checks', place: 'file', version: 2 },
        ] }, request: { url: 'https://review.example/change/17', ref: { provider: 'fixture', repository: 'review', number: 17 }, headSha: label + '-head', state: 'open' },
        selection, onSelect, addToInput: async body => { if(body==='Pending A') { await new Promise(resolve=>comment.current=resolve); return; } append(sessionId, workspaceId, body); } }),
      jsx(Run, { scope, pluginId: 'review-customizations', packageId: 'review-customizations', pluginRunId: sessionId + ':review', title: label + ' check', status: 'Complete' }),
      jsx(Sidechat, { scope, workspaceId }),
    ] });
  }
  ctx.miniSlots.register('main', ctx.miniSlots.bind((_owner, signal) => ({
    async create() {
      const workspaceId = ctx.miniWorkspaces.getSnapshot()[0]?.id;
      if (!workspaceId) throw new Error('Fixture workspace unavailable');
      const first = await ctx.miniSessions.create(workspaceId, { message: 'First review source', attachments: [] });
      const second = await ctx.miniSessions.create(workspaceId, { message: 'Second review source', attachments: [] });
      return { workspaceId, first: first.id, second: second.id };
    },
    append: (sessionId, workspaceId, body) => ctx.miniComposer.forScope({ kind: 'session', sessionId }, signal, workspaceId).insert(body),
    settings: () => ctx.miniSettings.open('review-connection'),
  }), 'common')(function Desk({ create, append, settings }) {
    const [pair, setPair] = useState();
    const [view, setView] = useState({ kind: 'list' });
    const [shown, setShown] = useState(true);
    return jsxs('div', { style: { padding: 16, overflow: 'auto', height: '100%' }, children: [
      jsx(PanelHeader, { title: 'Review desk', actions: jsx(Button, { onClick: settings, children: 'Review connection settings' }) }),
      !pair && jsx(Button, { onClick: async () => setPair(await create()), children: 'Create review sessions' }),
      jsx(factories['connectors.content'], { title: 'Review connectors', view, setView,
        entries: [{ id: 'review', title: 'Review server', description: 'Fixture-owned connector', enabled: true }],
        open: id => setView({ kind: 'server', id }) }),
      pair && jsx(Button, { onClick: () => setShown(!shown), children: shown ? 'Hide first review' : 'Show first review' }),
      pair && jsxs('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 24 }, children: [
        shown && jsx(SessionReview, { label: 'First', sessionId: pair.first, workspaceId: pair.workspaceId, append }),
        jsx(SessionReview, { label: 'Second', sessionId: pair.second, workspaceId: pair.workspaceId, append }),
      ] }),
    ] });
  }), { key: 'review-desk' });
  ctx.miniSlots.register('sidebar.panellist', () => jsx(Icon, { name: 'plugin' }), { id: 'review-desk', metadata: { title: 'Review desk' } });
  ctx.miniSlots.register('settings.section', function Connection({ close }) {
    const [notice, setNotice] = useState('Provider ready');
    const [pairings, setPairings] = useState([{ id: 'fixture-request', code: '12345678', origin: 'Local browser fixture' }]);
    const perform = async () => setNotice('Provider action accepted');
    return jsx(factories['settings.remoteConnection'], { title: 'Review connection', status: notice, available: true, pending: false,
      invitation: null, loginLink: null, pairings, canApprove: true, notice,
      create: perform, cancel: perform, reload: perform, copyLink: perform,
      decide: async id => { setPairings(items => items.filter(item => item.id !== id)); setNotice('Pairing settled'); },
      dismiss: () => setNotice('Provider ready'), close });
  }, { id: 'review-connection', metadata: { title: 'Review provider' } });
}
`;

const customizations = `
import { jsx, jsxs } from 'react/jsx-runtime';
import { Button } from 'mini-harness/ui-components';
export const inject = ['miniSlots', 'locale'];
export function apply(ctx) {
  const slots = ctx.miniSlots;
  const Content = slots.factory('conversation.content');
  const Details = slots.factory('conversation.session.panel.details');
  const stamp = (name, scope, value = '') => jsx('span', { 'data-extension-slot': name, 'data-extension-scope': scope.kind,
    'data-extension-session': scope.kind === 'session' ? scope.sessionId : '', children: name + ' ' + value });
  let menuAcquired = 0, menuReleased = 0;
  function menuLease(owner, signal) {
    document.body.dataset.menuAcquired = String(++menuAcquired);
    signal.addEventListener('abort', () => { document.body.dataset.menuReleased = String(++menuReleased); }, { once: true });
    const value = owner.getSnapshot();
    return { initialPath: value.target?.value.path ?? 'icon' };
  }
  slots.register('contextMenu.icon', slots.bind(menuLease, 'common')(function MenuIcon({ scope }) {
    return jsx('span', { 'aria-hidden': true, children: stamp('contextMenu.icon', scope) });
  }), { key: 'review-file' });
  slots.register('contextMenu.content', slots.bind(menuLease, 'common')(function MenuContent({ target, scope, dismiss, initialPath }) {
    return jsx(Button, { role: 'menuitem', onClick: dismiss, 'data-menu-initial-path': initialPath,
      children: stamp('contextMenu.content', scope, target.kind === 'file' ? target.value.path : target.kind) });
  }), { key: 'file' });
  slots.register('settings.remoteConnection.content', ({ scope, status, create, signal }) => jsxs('div', { children: [
    stamp('settings.remoteConnection.content', scope, status),
    jsx(Button, { onClick: () => create(signal), children: 'Request provider invitation' }),
  ] }), { priority: 10 });
  slots.register('settings.remoteConnection.extensions', ({ scope, pairings, decide, signal }) => jsxs('div', { children: [
    stamp('settings.remoteConnection.extensions', scope, String(pairings.length)),
    ...pairings.map(request => jsx(Button, { onClick: () => decide(request.id, 'allow', signal), children: 'Allow fixture pairing' }, request.id)),
  ] }), { id: 'review-pairing' });
  slots.register('settings.launcher.notifications', ({ scope, active, openSettings }) => jsx(Button, { onClick: () => openSettings('review-connection'),
    children: stamp('settings.launcher.notifications', scope, String(active)) }), { priority: 10 });
  slots.register('connectors.actions', ({ scope, setView }) => jsx(Button, { onClick: () => setView({ kind: 'new' }),
    children: stamp('connectors.actions', scope, 'Add connector') }), { id: 'review-add' });
  slots.register('connectors.custom', ({ scope, view }) => stamp('connectors.custom', scope, view.kind), {});
  for (const key of ['review-checks', 'review-jobs']) slots.register('conversation.session.panel.activity.icon', ({ scope }) => stamp('conversation.session.panel.activity.icon', scope, key), { key });
  slots.register('conversation.session.panel.section', ({ scope, presentation }) => jsxs('div', { children: [
    stamp('conversation.session.panel.section', scope, presentation),
    jsx(Details, { title: 'Provider checks', lines: ['Fixture-owned review report'], status: { state: 'ready', label: 'Ready' }, facts: [{ kind: 'duration', label: '1 second' }] }),
  ] }),
    { id: 'review-checks', metadata: { label: 'Review checks' } });
  for (const key of ['review-checks', 'environment']) slots.register('conversation.session.panel.section.actions', ({ scope }) => stamp('conversation.session.panel.section.actions', scope, key), { key });
  slots.register('conversation.session.panel.environment.row', ({ scope }) => stamp('conversation.session.panel.environment.row', scope), { id: 'review-environment' });
  for (const name of ['deliverables.file.actions', 'deliverables.review.file.actions']) slots.register(name, ({ scope, onAction }) => jsx(Button, {
    onClick: () => onAction('open', 'fixture-editor'), children: stamp(name, scope, 'Open in editor') }), { id: 'review-editor' });
  slots.register('forge.changes.toolbar', ({ scope, target, form, close }) => jsx(Button,{role:form==='menu'?'menuitem':undefined,onClick:close,children:stamp('forge.changes.toolbar',scope,target.sessionId+':'+form)}), { id: 'review-toolbar' });
  slots.register('forge.changes.file.menu', ({ scope, file, dismiss }) => jsx(Button, { role: 'menuitem', onClick: dismiss,
    children: stamp('forge.changes.file.menu', scope, file.path) }), { id: 'review-file' });
  for (const key of ['review-notes', 'review-checks']) slots.register('forge.diff.line.annotation', ({ scope, path, annotation }) => stamp('forge.diff.line.annotation', scope, key + ':' + path + ':' + annotation.version), { key });
  slots.register('forge.diff.comment.actions', ({ scope, empty, busy, send }) => jsx(Button, { disabled: empty || busy,
    onClick: () => send(async body => body === 'reject' ? 'Add review details' : undefined),
    children: stamp('forge.diff.comment.actions', scope, 'Post comment') }), { id: 'review-comment' });
  slots.register('forge.change-request.card.actions', ({ scope, headSha }) => stamp('forge.change-request.card.actions', scope, headSha ?? ''), { id: 'review-status' });
  slots.register('forge.review.conversation', ({ scope, workspaceId, headline }) => jsxs('section', { children: [
    stamp('forge.review.conversation', scope, headline), jsx(Content, { scope, workspaceId, hideChrome: true, view: 'chat' }),
  ] }), { priority: 10 });
  let live = 0;
  function count(value) { live += value; document.body.dataset.extensionBindings = String(live); }
  ctx.effect(() => () => { delete document.body.dataset.extensionBindings; });
  slots.register('sidechat.conversation', slots.bind((_owner, signal) => {
    count(1); signal.addEventListener('abort', () => count(-1), { once: true }); return {};
  }, 'common')(function Sidechat({ scope, workspaceId }) { return jsxs('section', { children: [
    stamp('sidechat.conversation', scope), jsx(Content, { scope, workspaceId, hideChrome: true, view: 'chat' }),
  ] }); }), { priority: 10 });
  slots.register('sidebar.chat.conversation', ({ scope, workspaceId }) => jsxs('section', { children: [
    stamp('sidebar.chat.conversation', scope), jsx(Content, { scope, workspaceId, hideChrome: true, view: 'chat' }),
  ] }), { priority: 10 });
  slots.register('tool.view.cordis', ({ scope, pluginId, packageId, pluginRunId }) => stamp('tool.view.cordis', scope, [pluginId, packageId, pluginRunId].join(':')), { key: 'review-customizations' });
}
`;

test('installed review plugins compose optional hosts, retain real session scopes and restore after unload', async ({
  page,
  launch,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const { host } = await launch({
    reply: () => 'Review source ready.',
    prepare(paths) {
      for (const [name, source] of [
        ['review-desk', desk],
        ['review-customizations', customizations],
      ] as const) {
        const folder = join(paths.plugins, name);
        mkdirSync(folder);
        writeFileSync(join(folder, 'web.js'), source);
        installClientFixture(paths, name);
      }
      addWebProfileEntries(paths, [
        {
          insert: [
            { id: 'extension-hosts', name: 'mini-harness/plugins/ui-extension-hosts', disabled: true },
            { id: 'review-desk', name: 'review-desk' },
            { id: 'review-customizations', name: 'review-customizations' },
          ],
        },
      ]);
    },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Review desk', exact: true }).click();
  await page.getByRole('button', { name: 'Create review sessions' }).click();
  const first = page.getByRole('region', { name: 'First review', exact: true });
  const second = page.getByRole('region', { name: 'Second review', exact: true });
  await expect(first).toBeVisible();
  await expect(first.getByRole('complementary', { name: 'Session details' })).toHaveCount(0);
  await patchSettings(host, [{ id: 'extension-hosts', disabled: false }]);
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '2');
  const firstId = await first.getAttribute('data-review-session');
  const secondId = await second.getAttribute('data-review-session');
  expect(firstId).not.toBe(secondId);
  await expect(first.locator('.message.assistant')).toContainText('Review source ready.');
  await expect(second.locator('.message.assistant')).toContainText('Review source ready.');
  for (const region of [first, second]) {
    const sessionId = await region.getAttribute('data-review-session');
    for (const marker of await region.locator('[data-extension-scope=session]').all())
      await expect(marker).toHaveAttribute('data-extension-session', sessionId!);
  }
  await first.getByRole('button', { name: 'Show 2 more · Environment' }).click();
  await expect(first.getByText('First value 6', { exact: true }).first()).toBeVisible();
  await expect(second.getByText('Second value 6', { exact: true })).toHaveCount(0);
  await first.getByRole('button', { name: 'First context menu' }).click();
  const menu = first.getByRole('menu', { name: 'First context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Open captured file' })).toBeFocused();
  await expect(page.locator('body')).toHaveAttribute('data-menu-acquired', '2');
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: /contextMenu.content First.ts/ })).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Slow captured action', exact: true }).click();
  // Programmatic completion controls represent an owner update while the native popup remains open.
  await first.getByRole('button', { name: 'First advance file target' }).evaluate((button) => {
    if (button instanceof HTMLButtonElement) button.click();
  });
  await expect(menu.locator('[data-menu-initial-path]')).toHaveAttribute(
    'data-menu-initial-path',
    'First.ts',
  );
  await first.getByRole('button', { name: 'First context menu' }).dispatchEvent('contextmenu');
  await expect(menu.locator('[data-menu-initial-path]')).toHaveAttribute(
    'data-menu-initial-path',
    'First.next.ts',
  );
  await expect(page.locator('body')).toHaveAttribute('data-menu-acquired', '4');
  await expect(page.locator('body')).toHaveAttribute('data-menu-released', '2');
  await first.getByRole('button', { name: 'First finish file action' }).evaluate((button) => {
    if (button instanceof HTMLButtonElement) button.click();
  });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(first.getByRole('button', { name: 'First context menu' })).toBeFocused();
  await expect(menu.locator('[data-extension-slot]')).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-menu-released', '4');
  await first.getByRole('button', { name: 'First advance file target' }).click();
  await first.getByRole('button', { name: 'Connect First', exact: true }).click();
  await expect(first.getByRole('status').filter({ hasText: 'Connected' })).toBeVisible();
  await expect(second.getByRole('status').filter({ hasText: 'Disconnected' })).toBeVisible();
  await first.getByRole('button', { name: /deliverables.file.actions .*Open in editor/ }).click();
  await expect(first.getByLabel('First file receipt')).toHaveText('First:open:fixture-editor');
  await second.getByRole('button', { name: /deliverables.review.file.actions .*Open in editor/ }).click();
  await expect(second.getByLabel('Second file receipt')).toHaveText('Second:open:fixture-editor');
  await first.getByRole('button', { name: 'File actions', exact: true }).click();
  await expect(first.getByRole('menuitem', { name: /forge.changes.file.menu First.ts/ })).toBeVisible();
  await first.getByRole('menuitem', { name: /forge.changes.file.menu First.ts/ }).click();
  await expect(first.locator('[data-extension-slot="forge.diff.line.annotation"]')).toHaveCount(2);
  await first.getByRole('button', { name: 'Line 1', exact: true }).click();
  await first.getByRole('textbox', { name: 'Comment', exact: true }).fill('Pending A');
  await first.getByRole('button', { name: 'Add to input', exact: true }).click();
  await expect(first.getByRole('textbox', { name: 'Comment', exact: true })).toBeDisabled();
  await first.getByRole('button', { name: 'First replace review source' }).click();
  await expect(first.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('');
  await first.getByRole('textbox', { name: 'Comment', exact: true }).fill('Owned by target B');
  await first.getByRole('button', { name: 'First finish old comment' }).click();
  await expect(first.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('Owned by target B');
  await expect(first.getByRole('textbox', { name: 'Comment', exact: true })).toBeEnabled();
  await first.getByRole('textbox', { name: 'Comment', exact: true }).fill('reject');
  await first.getByRole('button', { name: /forge.diff.comment.actions .*Post comment/ }).click();
  await expect(first.getByRole('alert')).toHaveText('Add review details');
  await first.getByRole('textbox', { name: 'Comment', exact: true }).fill('Approved line');
  await first.getByRole('button', { name: 'Add to input', exact: true }).click();
  await expect(first.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('Approved line');
  await expect(second.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('');
  await first.evaluate((node) => {
    node.style.width = '300px';
  });
  const actions = first.getByRole('button', { name: 'Change actions', exact: true });
  await expect(actions).toBeVisible();
  await expect(first.locator('[data-extension-slot="forge.changes.toolbar"]')).toHaveCount(0);
  await actions.focus();
  await page.keyboard.press('ArrowDown');
  const toolbarAction = first.getByRole('menuitem', { name: /forge.changes.toolbar .*:menu/ });
  await expect(toolbarAction).toBeFocused();
  await expect(first.locator('[data-extension-slot="forge.changes.toolbar"]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(actions).toBeFocused();
  await expect(first.locator('[data-extension-slot="forge.changes.toolbar"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 780 });
  await actions.click();
  await expect(toolbarAction).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await first.evaluate((node) => {
    node.style.removeProperty('width');
  });
  await first.getByRole('combobox', { name: 'View', exact: true }).click();
  await first.getByRole('option', { name: 'Conversation', exact: true }).click();
  await expect(first.locator('[data-extension-slot="forge.review.conversation"]')).toBeVisible();
  await page.getByRole('button', { name: /connectors.actions .*Add connector/ }).click();
  await expect(page.locator('[data-extension-slot="connectors.custom"]')).toHaveText('connectors.custom new');
  await page.getByRole('button', { name: 'Review connection settings', exact: true }).click();
  await page.getByRole('button', { name: 'Request provider invitation', exact: true }).click();
  await expect(page.locator('[data-extension-slot="settings.remoteConnection.content"]')).toContainText(
    'Provider action accepted',
  );
  await page.getByRole('button', { name: 'Allow fixture pairing', exact: true }).click();
  await expect(page.locator('[data-extension-slot="settings.remoteConnection.extensions"]')).toHaveText(
    'settings.remoteConnection.extensions 0',
  );
  await patchSettings(host, [{ id: 'review-customizations', disabled: true }]);
  await expect(page.getByRole('heading', { name: 'Review connection', exact: true })).toBeVisible();
  await expect(page.getByText('Pairing settled', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await patchSettings(host, [{ id: 'review-customizations', disabled: false }]);
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '2');
  await page.getByRole('button', { name: 'Hide first review', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '1');
  await page.getByRole('button', { name: 'Show first review', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '2');
  await expect(first.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('Approved line');
  const sessionRow = page
    .locator('.session-row')
    .filter({ has: page.locator('[id="session-' + firstId + '"]') });
  await sessionRow.hover();
  await sessionRow.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Open conversation beside', exact: true }).click();
  await expect(
    page.locator('[data-sidebar-chat] [data-extension-slot="sidebar.chat.conversation"]'),
  ).toHaveAttribute('data-extension-session', firstId!);
  await patchSettings(host, [{ id: 'extension-hosts', disabled: true }]);
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '0');
  await expect(page.locator('[data-sidebar-chat]')).toHaveCount(0);
  await patchSettings(host, [{ id: 'extension-hosts', disabled: false }]);
  await expect(page.locator('body')).toHaveAttribute('data-extension-bindings', '2');
  await expect(
    page.locator('[data-sidebar-chat] [data-extension-slot="sidebar.chat.conversation"]'),
  ).toHaveAttribute('data-extension-session', firstId!);
  await page.reload();
  await expect(
    page.locator('[data-sidebar-chat] [data-extension-slot="sidebar.chat.conversation"]'),
  ).toHaveAttribute('data-extension-session', firstId!);
  expect(errors).toEqual([]);
});
