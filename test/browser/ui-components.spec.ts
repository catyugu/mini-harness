import { installClientFixture } from '../support/plugin-fixture.ts';
import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addWebProfileEntries, browserTest as test, openApp } from '../support/browser.ts';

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
import { Button, Field, FileTypeIcon, OverflowActions, Select, usePopover } from 'mini-harness/ui-components';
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
  ctx.miniSlots.register('shell.overlay', function Fixture({ signal }) {
    return jsx('section', {
      'aria-label': 'Action fixture',
      style: { position: 'fixed', top: '50px', left: '16px', width: '560px', zIndex: 5 },
      children: jsx(OverflowActions, { id: 'fixture-actions', label: 'More actions', actions: [
        jsx(Button, { children: 'A' }, 'a'),
        jsx('input', { style: { width: '100%' }, size: 16, 'aria-label': 'Draft' }, 'draft'),
        jsx(Details, { signal }, 'details'),
      ] }),
    });
  }, {id:'fixture-actions'});
  ctx.miniSlots.register('shell.overlay', function SelectionFixture({signal}) {
    const [saved,setSaved] = useState('');
    return jsxs('form', { 'aria-label':'Selection fixture', style:{position:'fixed',top:'240px',left:'16px',width:'280px',zIndex:5},
      onSubmit(event){event.preventDefault();setSaved(String(new FormData(event.currentTarget).get('fruit')));},
      children:[
        jsx(Field,{label:'Fruit',description:'Choose a fruit for this form.',children:jsx(Select,{signal,label:'Fruit',name:'fruit',defaultValue:'alpha',options:[
          {value:'alpha',label:'Alpha'},{value:'beta',label:'Beta',disabled:true},{value:'gamma',label:'Gamma'},{value:'delta',label:'Delta'},
        ]})}),
        jsx(Button,{type:'submit',children:'Read selection'}),jsx('output',{'aria-label':'Saved selection',children:saved}),
        jsx('div',{children:['C:/work/PACKAGE.JSON','package.json','src/types.d.ts','unknown','constructor','__proto__'].map(path=>
          jsx('span',{'data-icon-path':path,children:jsx(FileTypeIcon,{path})},path))}),
      ]
    });
  },{id:'fixture-selection'});
}

`,
      );
      installClientFixture(paths, 'primitive-fixture');
      addWebProfileEntries(paths, [{ insert: [{ id: 'primitive-fixture', name: 'primitive-fixture' }] }]);
    },
  });
  await openApp(page, host);
  const area = page.getByRole('region', { name: 'Action fixture' });
  const draft = page.getByRole('textbox', { name: 'Draft' });
  const more = page.getByRole('button', { name: 'More actions' });
  await draft.fill('Unsaved input');
  await area.evaluate((node) => (node.style.width = '145px'));
  await expect(more).toBeFocused();
  await expect(area.getByRole('button', { name: 'A', exact: true })).toBeVisible();
  await expect(draft).toBeHidden();
  await more.click();
  const overflow = page.getByRole('region', { name: 'More actions' });
  await expect(overflow.getByRole('button', { name: 'A', exact: true })).toHaveCount(0);
  await expect(overflow.getByRole('textbox', { name: 'Draft' })).toHaveValue('Unsaved input');
  const details = page.getByRole('button', { name: 'Open details' });
  await details.click();
  const action = page.getByRole('button', { name: 'Detail action' });
  await expect(action).toBeFocused();
  const initial = (await action.boundingBox())!.y;
  await area.evaluate((node) => (node.style.top = '100px'));
  await expect.poll(async () => (await action.boundingBox())?.y ?? 0).toBeGreaterThan(initial + 30);
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  const anchor = overflow.locator('button', { hasText: 'Open details' });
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
  const select = page.getByRole('combobox', { name: 'Fruit', exact: true });
  await expect(select).toHaveAccessibleDescription('Choose a fruit for this form.');
  await select.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Alpha' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Gamma' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('option', { name: 'Delta' })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('option', { name: 'Alpha' })).toBeFocused();
  await page.keyboard.press('g');
  await expect(page.getByRole('option', { name: 'Gamma' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(select).toBeFocused();
  await page.getByRole('button', { name: 'Read selection' }).click();
  await expect(page.getByLabel('Saved selection')).toHaveText('gamma');
  await select.click();
  await page.keyboard.press('Escape');
  await expect(select).toBeFocused();
  await select.click();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Read selection' })).toBeFocused();
  await expect(page.getByRole('listbox', { name: 'Fruit' })).toBeHidden();
  const icons = page.locator('[data-icon-path] img');
  await expect
    .poll(() =>
      icons.evaluateAll((nodes) =>
        nodes.every(
          (node) => (node as HTMLImageElement).complete && (node as HTMLImageElement).naturalWidth > 0,
        ),
      ),
    )
    .toBe(true);
  const sources = await icons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src')));
  expect(sources[0]).toBe(sources[1]);
  expect(sources[2]).toContain('ts-types.svg');
  expect(sources[3]).toBe(sources[4]);
  expect(sources[4]).toBe(sources[5]);
});
