import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installClientFixture } from '../support/plugin-fixture.ts';
import { readProviderConfiguration, writeProviderConfiguration } from '../support/mock-provider.ts';
import { browserTest as test, chooseModel, openApp, addWebProfileEntries } from '../support/browser.ts';

test('create and edit a provider, reconcile its discovered catalog, and use the saved model', async ({
  page,
  launch,
}) => {
  const cost = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
  const { host, mock, paths } = await launch({
    prepare(paths) {
      const config = readProviderConfiguration(paths.home);
      Object.assign(config.models[0]!, {
        compat: { requiresToolResultName: true },
        thinkingLevelMap: { high: 'high' },
        cost,
      });
      writeProviderConfiguration(paths.home, config);
    },
  });
  await page.setViewportSize({ width: 420, height: 780 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await openApp(page, host);
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Model', exact: true }).click();
  await settings.getByRole('button', { name: 'Add provider' }).click();
  await settings.getByText('Custom API', { exact: true }).click();
  const form = settings.getByRole('form', { name: 'Add provider' });
  await form.getByLabel('Provider ID').fill('gui-added');
  await form.getByLabel('Display name', { exact: true }).fill('GUI Provider');
  await form.getByLabel('API endpoint').fill(mock.url);
  await form.getByLabel('API key').fill('test-only-key');
  await form.getByRole('button', { name: 'Add model', exact: true }).click();
  await form.getByLabel('Model ID').fill('manual-only');
  await form.getByRole('button', { name: 'Fetch available models' }).click();
  const discovery = page.getByRole('dialog', { name: 'Select models' });
  await discovery.getByRole('checkbox', { name: 'Select all' }).check();
  await discovery.getByRole('button', { name: 'Apply selection' }).click();
  await form.getByRole('button', { name: 'Create provider', exact: true }).click();
  await settings.getByRole('button', { name: 'Edit GUI Provider', exact: true }).click();
  const editor = settings.getByRole('form', { name: 'Edit GUI Provider' });
  const rows = editor.getByRole('group', { name: 'Model', exact: true });
  await expect(rows).toHaveCount(3);
  const discovered = rows.last();
  await discovered.getByRole('button', { name: 'Advanced model settings' }).click();
  await expect(discovered.getByRole('spinbutton', { name: 'Context window' })).toHaveValue('65536');
  await discovered.getByLabel('Display name').fill('GUI Model edited');
  await editor.getByRole('button', { name: 'Fetch available models' }).click();
  await discovery.getByRole('checkbox', { name: 'mock-model', exact: true }).uncheck();
  await discovery.getByRole('button', { name: 'Apply selection' }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByLabel('Model ID')).toHaveValue('manual-only');
  await expect(rows.last().getByLabel('Display name')).toHaveValue('GUI Model edited');
  await rows.last().getByRole('button', { name: 'Advanced model settings' }).click();
  await rows
    .last()
    .getByLabel('Drag to reorder')
    .dragTo(rows.first(), {
      targetPosition: { x: 20, y: 8 },
    });
  await expect(rows.last().getByLabel('Model ID')).toHaveValue('manual-only');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await settings.getByRole('button', { name: 'Edit GUI Provider', exact: true }).click();
  await expect(
    editor.getByRole('group', { name: 'Model', exact: true }).last().getByLabel('Model ID'),
  ).toHaveValue('manual-only');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await settings.getByRole('button', { name: 'Edit local-mock', exact: true }).click();
  const native = settings.getByRole('form', { name: 'Edit local-mock' });
  await native.getByRole('combobox', { name: 'API protocol' }).click();
  await page.getByRole('option', { name: 'Google Generative AI', exact: true }).click();
  await native.getByRole('button', { name: 'Save changes' }).click();
  await page
    .getByRole('dialog', { name: 'Change API protocol' })
    .getByRole('button', { name: 'Save changes' })
    .click();
  await expect(settings.getByText('Provider saved.', { exact: true })).toBeVisible();
  const saved = readProviderConfiguration(paths.home);
  expect(saved.api).toBe('google-generative-ai');
  expect(saved.models[0]!.cost).toEqual(cost);
  expect(saved.models[0]!).not.toHaveProperty('compat');
  expect(saved.models[0]!).not.toHaveProperty('thinkingLevelMap');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.setViewportSize({ width: 1440, height: 820 });
  await chooseModel(page, 'GUI Model edited');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Configured from GUI');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.message.assistant')).toHaveText('Mock response', { timeout: 60_000 });
  expect(mock.requests.at(-1)?.model).toBe('discovered-model');
});

test('model factories and provider extension slots mount in their actual owners', async ({
  page,
  launch,
}) => {
  const { host } = await launch({
    prepare(paths) {
      const folder = join(paths.plugins, 'models-fixture');
      mkdirSync(folder);
      writeFileSync(
        join(folder, 'web.js'),
        `
import {jsx,jsxs} from 'react/jsx-runtime';
import {useState} from 'react';
export const inject=['miniSlots','miniModels','locale'];
export function apply(ctx){
 const Picker=ctx.miniSlots.factory('models.picker');
 let live=0; document.body.dataset.modelMenuBindings='0';
 const lease=(_owner,signal)=>{document.body.dataset.modelMenuBindings=String(++live);signal.addEventListener('abort',()=>document.body.dataset.modelMenuBindings=String(--live),{once:true});return {};};
 function Instance({name}){const [choice,select]=useState(null);return jsx(Picker,{label:name,emptyLabel:name,choice,select});}
 ctx.miniSlots.register('shell.overlay',()=>jsxs('section',{'aria-label':'Independent pickers',style:{position:'fixed',top:60,left:20,zIndex:5},children:[jsx(Instance,{name:'First picker'}),jsx(Instance,{name:'Second picker'})]}),{id:'model-fixtures'});
 ctx.miniSlots.register('conversation.input.model.options',ctx.miniSlots.bind(lease,'common')(({openPane})=>jsxs('div',{children:[jsx('button',{type:'button',role:'menuitem',onClick:()=>openPane({key:'fixture',title:'Model detail fixture'}),children:'Open model detail'}),jsx('button',{type:'button',role:'menuitem',onClick:()=>openPane({key:'plain',title:'Plain model detail'}),children:'Open plain detail'})]})),{id:'fixture-options'});
 ctx.miniSlots.register('conversation.input.model.pane',({reportFailure})=>jsxs('div',{children:[jsx('input',{'aria-label':'Pane draft',autoFocus:true}),jsx('button',{type:'button',onClick:()=>reportFailure('Selection fixture failure'),children:'Report failure'})]}),{key:'fixture'});
 ctx.miniSlots.register('conversation.input.model.pane',({dismiss,reportFailure})=>jsx('button',{type:'button',onClick:()=>{dismiss();Promise.resolve().then(()=>reportFailure('Failure after dismissal'));},children:'Finish outside'}),{key:'plain'});
 ctx.miniSlots.register('conversation.input.model.label',({model,placement})=>jsx('span',{children:placement+' '+model.name}),{});
 ctx.miniSlots.register('settings.models.provider-card',({provider,configured,keyConfigured})=>jsx('p',{children:'Provider extension '+provider.id+' '+configured+' '+keyConfigured}),{key:'llm-pi-ai'});
 ctx.miniSlots.register('settings.models.sign-in',({useApiKey})=>jsx('button',{type:'button',onClick:useApiKey,children:'Use API credential'}),{});
 ctx.miniSlots.register('settings.models.footer',()=>jsx('p',{children:'Model settings footer'}),{id:'fixture-footer'});
}`,
      );
      const provider = readProviderConfiguration(paths.home);
      writeProviderConfiguration(paths.home, {
        ...provider,
        id: 'unkeyed-route',
        name: 'Unkeyed route',
        apiKeyEnv: 'MISSING_FIXTURE_KEY',
      });
      installClientFixture(paths, 'models-fixture');
      addWebProfileEntries(paths, [{ insert: [{ id: 'models-fixture', name: 'models-fixture' }] }]);
    },
  });
  await openApp(page, host);
  const first = page.getByRole('button', { name: 'First picker', exact: true });
  const second = page.getByRole('button', { name: 'Second picker', exact: true });
  await expect(page.locator('body')).toHaveAttribute('data-model-menu-bindings', '0');
  await first.click();
  await expect(page.locator('body')).toHaveAttribute('data-model-menu-bindings', '1');
  await page.getByRole('menuitem', { name: 'Open model detail' }).click();
  await expect(page.getByRole('textbox', { name: 'Pane draft' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Pane draft' }).fill('Owned by first');
  await page.getByRole('button', { name: 'Report failure' }).click();
  await expect(page.getByRole('alert')).toContainText('Selection fixture failure');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Open model detail' })).toBeFocused();
  await page.getByRole('combobox', { name: 'Search models' }).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(first).toContainText('trigger Mock Model');
  await expect(page.locator('body')).toHaveAttribute('data-model-menu-bindings', '0');
  await first.click();
  await expect(page.getByText('menu Mock Model', { exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Open plain detail' }).click();
  await expect(page.getByRole('dialog', { name: 'Plain model detail', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('menuitem', { name: 'Open plain detail' })).toBeFocused();
  await page.getByRole('menuitem', { name: 'Open plain detail' }).click();
  await page.getByRole('button', { name: 'Finish outside' }).click();
  await expect(first).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText('Failure after dismissal');
  await expect(page.locator('body')).toHaveAttribute('data-model-menu-bindings', '0');
  await expect(second).toHaveText('Second picker');
  await second.click();
  await expect(page.getByRole('combobox', { name: 'Search models' })).toHaveValue('');
  await page.getByRole('menuitem', { name: 'Open model detail' }).click();
  await expect(page.getByRole('textbox', { name: 'Pane draft' })).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(second).toBeFocused();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'Model', exact: true })
    .click();
  await expect(page.getByText('Provider extension local-mock true true', { exact: true })).toBeVisible();
  await expect(page.getByText('Provider extension unkeyed-route true false', { exact: true })).toBeVisible();
  await expect(page.getByText('Model settings footer')).toBeVisible();
  await page.getByRole('button', { name: 'Add provider', exact: true }).click();
  await page.getByRole('button', { name: 'Use API credential' }).click();
  await expect(page.getByRole('form', { name: 'Add provider' })).toBeVisible();
});
