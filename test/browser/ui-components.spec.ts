import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test } from '../support/browser.ts';

test('overflow preserves controls and follows an anchor moved by container layout', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'primitive-fixture');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import { jsx, jsxs } from 'react/jsx-runtime';
import { useRef, useState } from 'react';
import { Button, OverflowActions, usePopover } from 'mini-harness/ui-components';
export const inject = ['miniSlots'];
const placement = { prefer: 'above' };
function Details({ signal }) {
  const [expanded, setExpanded] = useState(false);
  const action = useRef(null);
  const popup = usePopover(signal, placement);
  return jsxs('div', { children: [
    jsx(Button, { ref: popup.trigger, children: 'Open details', onClick: () => {
      if (popup.isOpen()) popup.hide();
      else { popup.show(); action.current.focus(); }
    } }),
    jsxs('div', { ref: popup.panel, popover: 'auto', className: 'ui-popover',
      role: 'region', 'aria-label': 'Details', children: [
        jsx(Button, { ref: action, onClick: () => setExpanded(!expanded), children: 'Detail action' }),
        jsx('div', { hidden: !expanded, style: { height: '48px' }, children: 'Expanded details' }),
      ] }),
  ] });
}
export function apply(ctx) {
  ctx.miniSlots.register('dialog.root', function Fixture({ signal }) {
    const [extra, setExtra] = useState(false);
    return jsxs('section', {
      'aria-label': 'Action fixture',
      style: { position: 'fixed', top: '50px', left: '16px', width: '560px', zIndex: 5 },
      children: [
        jsx(OverflowActions, { id: 'fixture-actions', label: 'More actions', actions: [
          jsx(Button, { children: 'A' }, 'a'),
          ...(extra ? [jsx(Button, { children: 'Extra' }, 'extra')] : []),
          jsx('input', { style: { width: '100%' }, size: 16, 'aria-label': 'Draft' }, 'draft'),
          jsx(Details, { signal }, 'details'),
        ] }),
        jsx(Button, { onClick: () => setExtra(!extra), children: 'Toggle extra' }),
      ],
    });
  });
}

`,
      );
      addWebProfileEntries(paths, [
        { id: 'primitive-fixture', browser: '../../plugins/primitive-fixture/web.js' },
      ]);
    },
  });
  await page.goto(host.url + '/#token=' + host.token);
  const area = page.getByRole('region', { name: 'Action fixture' });
  const draft = page.getByRole('textbox', { name: 'Draft' });
  const more = page.getByRole('button', { name: 'More actions' });
  await draft.fill('Unsaved input');
  const identity = await draft.elementHandle();
  for (let index = 0; index < 2; index++) {
    await area.getByRole('button', { name: 'Toggle extra' }).click();
    await expect(draft).toHaveValue('Unsaved input');
    expect(await identity?.evaluate((node) => node.isConnected)).toBe(true);
  }
  await draft.focus();
  await area.evaluate((node) => (node.style.width = '145px'));
  await expect(more).toBeFocused();
  await expect(area.getByRole('button', { name: 'A', exact: true })).toBeVisible();
  await expect(draft).toBeHidden();
  await more.click();
  const overflow = page.getByRole('region', { name: 'More actions' });
  await expect(overflow).toBeVisible();
  await expect(draft).toHaveValue('Unsaved input');
  const a = area.getByRole('button', { name: 'A', exact: true });
  await expect.poll(() => a.evaluate((node) => node.closest('.ui-action-item')?.assignedSlot?.name)).toBe('');
  await expect
    .poll(() => draft.evaluate((node) => node.closest('.ui-action-item')?.assignedSlot?.name))
    .toBe('overflow');
  const details = page.getByRole('button', { name: 'Open details' });
  await details.click();
  const action = page.getByRole('button', { name: 'Detail action' });
  await expect(action).toBeFocused();
  const initial = (await action.boundingBox())!.y;
  await area.evaluate((node) => (node.style.top = '100px'));
  await expect.poll(async () => (await action.boundingBox())?.y ?? 0).toBeGreaterThan(initial + 30);
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  const anchor = area.locator('button').filter({ hasText: 'Open details' });
  for (const blockedBy of ['inert', 'visibility']) {
    await details.click();
    await expect(action).toBeFocused();
    await anchor.evaluate((node, reason) => {
      if (reason === 'inert') node.setAttribute('inert', '');
      else node.style.visibility = 'hidden';
    }, blockedBy);
    await expect(action).toBeHidden();
    await anchor.evaluate((node) => {
      node.removeAttribute('inert');
      node.style.removeProperty('visibility');
    });
  }
  await details.focus();
  await area.evaluate((node) => (node.style.width = '560px'));
  await expect(more).toBeHidden();
  await expect(details).toBeFocused();
  await expect(draft).toHaveValue('Unsaved input');
});
