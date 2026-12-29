import { createFixturePaths, writeClientFixture, installClientFixture } from '@mini-harness/test-support';
import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

test('controlled menus, tooltips and modals retain native action identity and focus', async ({ page }) => {
  const home = createFixturePaths('http://127.0.0.1:1/v1');
  const env = { ...process.env, MINI_HARNESS_HOME: home.paths.home };
  const cli = (...args: string[]) =>
    promisify(execFile)(process.execPath, [resolve('dist/bin/mini-harness.js'), ...args], {
      cwd: home.paths.cwd,
      env,
      timeout: 90000,
    });
  let stopped: Promise<unknown> = Promise.resolve();
  try {
    const id = 'primitive-fixture';
    writeClientFixture(
      join(home.paths.plugins, id),
      `
import { jsx, jsxs } from 'react/jsx-runtime';
import { useRef, useState } from 'react';
import { Button, Input, Menu, MenuItemButton, Modal, Tooltip } from '@catyugu/mini-harness/ui-primitives';
export const inject = ['miniSlots'];
export function apply(ctx) {
  ctx.miniSlots.inject('dialog.root', () => ctx.miniSlots.register({ name: 'dialog.root', id: 'primitive-fixture' }, function Fixture() {
    const [open, setOpen] = useState(false);
    const [modal, setModal] = useState(false);
    const [selected, setSelected] = useState('first');
    const hintAnchor = useRef(null);
    return jsxs('section', {
      'aria-label': 'Action fixture',
      style: { position: 'fixed', top: '50px', left: '16px', width: '560px', zIndex: 5,
        display: 'flex', flexWrap: 'wrap', gap: '8px' },
      children: [
        jsx(Tooltip, { label: 'Action explanation', side: 'left', disabled: selected === 'radio',
          children: jsx(Button, { ref: hintAnchor, title: '', children: 'A',
            onClick: () => { hintAnchor.current.dataset.activated = 'yes'; } }),
        }),
        jsx(Input, { style: { width: '160px', maxWidth: '100%' }, 'aria-label': 'Draft' }),
        jsx(Menu, { open, onClose: () => setOpen(false), autoFocus: true, label: 'Details',
          anchor: jsx(Button, { children: 'Open details', 'aria-haspopup': 'menu', 'aria-expanded': open,
            onClick: () => setOpen(!open) }),
          items: [
            { id: 'first', label: 'First' },
            { id: 'unavailable', label: 'Unavailable', description: 'Disabled reason', disabled: true },
            { id: 'dialog', label: 'Open dialog' },
          ],
          onSelect: (id) => { setSelected(id); if (id === 'dialog') setModal(true); },
          children: jsx(MenuItemButton, { role: 'menuitemradio', 'aria-checked': selected === 'radio',
            onClick: () => { setSelected('radio'); setOpen(false); }, children: 'Radio choice' }),
        }),
        jsx(Modal, { open: modal, onClose: () => setModal(false), title: 'Example dialog', closeLabel: 'Close example',
          children: jsx(Input, { 'aria-label': 'Modal draft', 'data-modal-autofocus': true }),
          footer: jsx(Button, { onClick: () => setModal(false), children: 'Done' }),
        }),
      ],
    });
  }));
}
`,
    );
    installClientFixture(home.paths, id);
    const patch = join(home.root, 'controls.yml');
    await writeFile(
      patch,
      JSON.stringify([{ insert: [{ id, name: id + '/frontend/browser', runtime: 'browser' }] }]),
    );
    const host = cli('web', '--patch', patch, '--port', '0', '--no-open');
    stopped = host;
    void stopped.catch(() => {});
    let output = '';
    host.child.stdout!.on('data', (data) => (output += data));
    const address = () => output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]+/)?.[0];
    await expect.poll(address, { timeout: 20000 }).toBeDefined();
    await page.goto(address()!);
    const area = page.getByRole('region', { name: 'Action fixture' });
    await expect(area).toBeVisible();
    const draft = page.getByRole('textbox', { name: 'Draft', exact: true });
    const details = page.getByRole('button', { name: 'Open details' });
    const action = area.getByRole('button', { name: 'A', exact: true });
    const tooltip = page.getByRole('tooltip');
    await action.evaluate((node) => {
      node.dataset.retained = 'yes';
    });
    await action.hover();
    await expect(tooltip).toHaveText('Action explanation');
    await expect(tooltip).toHaveAttribute('data-side', 'right');
    await expect(tooltip).toBeVisible();
    expect((await tooltip.boundingBox())!.x).toBeGreaterThanOrEqual(12);
    await action.click();
    await expect(tooltip).toHaveCount(0);
    await expect(action).toHaveAttribute('data-activated', 'yes');
    await page.mouse.move(0, 0);
    await action.dispatchEvent('pointerenter', { pointerType: 'touch' });
    await expect(tooltip).toHaveCount(0);
    await draft.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(action).toBeFocused();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(tooltip).toHaveCount(0);
    await draft.fill('Unsaved input');
    await draft.evaluate((node) => {
      node.dataset.retained = 'yes';
    });
    await area.evaluate((node) => (node.style.width = '145px'));
    await expect(draft).toBeVisible();
    await expect(draft).toBeFocused();
    await expect(area.getByRole('button', { name: 'A', exact: true })).toBeVisible();
    await details.click();
    const first = page.getByRole('menuitem', { name: 'First', exact: true });
    await expect(first).toBeFocused();
    const initial = (await first.boundingBox())!.y;
    await area.evaluate((node) => (node.style.top = '100px'));
    await expect.poll(async () => (await first.boundingBox())?.y ?? 0).toBeGreaterThan(initial + 30);
    await page.keyboard.press('ArrowDown');
    const unavailable = page.getByRole('menuitem', { name: /Unavailable/ });
    await expect(unavailable).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'Details' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.getByRole('menuitemradio', { name: 'Radio choice', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(details).toBeFocused();
    await details.click();
    const radio = page.getByRole('menuitemradio', { name: 'Radio choice', exact: true });
    await expect(radio).toBeFocused();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
    await expect(radio).toHaveAccessibleName('Radio choice');
    await expect(radio.locator('svg[aria-hidden=true]')).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('menuitem', { name: 'Open dialog' })).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Example dialog' });
    await expect(dialog.getByRole('textbox', { name: 'Modal draft' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close example' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(details).toBeFocused();
    for (const blockedBy of ['inert', 'visibility']) {
      await details.click();
      await expect(first).toBeFocused();
      const anchor = await details.evaluateHandle((node) => node);
      await anchor.evaluate((node, reason) => {
        if (reason === 'inert') node.setAttribute('inert', '');
        else node.style.visibility = 'hidden';
      }, blockedBy);
      await expect(page.getByRole('menu', { name: 'Details' })).toHaveCount(0);
      await anchor.evaluate((node) => {
        node.removeAttribute('inert');
        node.style.removeProperty('visibility');
      });
      await anchor.dispose();
    }
    await details.focus();
    await area.evaluate((node) => (node.style.width = '560px'));
    await expect(details).toBeFocused();
    await expect(draft).toHaveValue('Unsaved input');
    await expect(draft).toHaveAttribute('data-retained', 'yes');
    await expect(action).toHaveAttribute('data-retained', 'yes');
  } finally {
    try {
      await cli('stop');
    } finally {
      await stopped.finally(() => rm(home.root, { recursive: true, force: true }));
    }
  }
});
