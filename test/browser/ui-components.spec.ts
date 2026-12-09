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
import * as ui from 'mini-harness/ui-components';
export const inject = [];
export function apply(ctx) {
  const signal = ctx.fiber.signal;
  const area = document.createElement('section');
  area.setAttribute('aria-label', 'Action fixture');
  area.style.cssText = 'position:fixed;top:50px;left:16px;width:560px;z-index:5';
  const draft = document.createElement('input');
  draft.style.width = '100%';
  draft.size = 16;
  draft.setAttribute('aria-label', 'Draft');
  const nested = ui.button('Open details');
  const panel = document.createElement('div');
  panel.popover = 'auto';
  panel.className = 'ui-popover';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Details');
  const dismiss = ui.button('Detail action');
  dismiss.autofocus = true;
  const content = document.createElement('div');
  content.textContent = 'Expanded details';
  content.style.height = '48px';
  content.hidden = true;
  dismiss.onclick = () => content.hidden = !content.hidden;
  panel.append(dismiss, content);
  const details = document.createElement('div');
  details.append(nested, panel);
  nested.onclick = ui.bindPopover(nested, panel, signal, { prefer: 'above' });
  ctx.effect(() => {
    document.body.append(area);
    return () => area.remove();
  });
  ui.overflowActions(area, 'More actions', signal)([ui.button('A'), draft, details]);
}
`,
      );
      addWebProfileEntries(paths, [
        { insert: [{ id: 'primitive-fixture', browser: '../../plugins/primitive-fixture/web.js' }] },
      ]);
    },
  });
  await page.goto(host.url + '/#token=' + host.token);
  const area = page.getByRole('region', { name: 'Action fixture' });
  const draft = page.getByRole('textbox', { name: 'Draft' });
  const more = page.getByRole('button', { name: 'More actions' });
  await draft.fill('Unsaved input');
  await area.evaluate((node) => (node.style.width = '145px'));
  await expect(more).toBeFocused();
  await more.click();
  const overflow = page.getByRole('region', { name: 'More actions' });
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
});
