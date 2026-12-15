import { expect } from '@playwright/test';
import { readProviderConfiguration, writeProviderConfiguration } from '../support/mock-provider.ts';
import { browserTest as test, chooseModel, openApp } from '../support/browser.ts';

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
        thinkingLevels: { high: 'high' },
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
  const modes = settings.getByRole('tablist', { name: 'Provider type' });
  const builtinTab = modes.getByRole('tab', { name: 'Built-in provider' });
  const customTab = modes.getByRole('tab', { name: 'Custom API' });
  const form = settings.getByRole('form', { name: 'Add provider' });
  await form.getByRole('combobox', { name: 'Provider', exact: true }).selectOption({ label: 'OpenAI' });
  await form.getByLabel('API key').fill('unsaved-built-in-key');
  await form.getByRole('button', { name: 'Custom settings' }).click();
  await form.getByLabel('API endpoint').fill(mock.url);
  await builtinTab.focus();
  await builtinTab.press('End');
  await expect(customTab).toBeFocused();
  await expect(customTab).toHaveAttribute('aria-selected', 'true');
  await form.getByLabel('Provider ID').fill('gui-added');
  await form.getByLabel('Display name', { exact: true }).fill('GUI Provider');
  await form.getByLabel('API endpoint').fill(mock.url);
  await form.getByLabel('API key').fill('test-only-key');
  await form.getByRole('button', { name: 'Add model', exact: true }).click();
  await form.getByLabel('Model ID').fill('manual-only');
  await customTab.focus();
  await customTab.press('Home');
  await expect(builtinTab).toBeFocused();
  await expect(form.getByLabel('API key')).toHaveValue('unsaved-built-in-key');
  await expect(form.getByLabel('API endpoint')).toHaveValue(mock.url);
  await builtinTab.press('ArrowRight');
  await expect(customTab).toBeFocused();
  await expect(form.getByLabel('Provider ID')).toHaveValue('gui-added');
  await expect(form.getByLabel('Display name', { exact: true }).first()).toHaveValue('GUI Provider');
  await expect(form.getByLabel('API key')).toHaveValue('test-only-key');
  await expect(form.getByLabel('API endpoint')).toHaveValue(mock.url);
  await expect(form.getByLabel('Model ID')).toHaveValue('manual-only');
  await form.getByRole('button', { name: 'Fetch available models' }).click();
  const discovery = page.getByRole('dialog', { name: 'Select models' });
  await expect(page.getByRole('tab', { name: 'Built-in provider', includeHidden: true })).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Custom API', includeHidden: true })).toBeDisabled();
  await discovery.getByRole('checkbox', { name: 'Select all' }).check();
  await discovery.getByRole('button', { name: 'Apply selection' }).click();
  await expect(builtinTab).toBeEnabled();
  await expect(customTab).toBeEnabled();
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
  await expect(discovery.getByRole('checkbox', { name: 'Select all' })).toHaveJSProperty(
    'indeterminate',
    true,
  );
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
  const protocol = native.getByRole('combobox', { name: 'API protocol', exact: true });
  const model = native.getByRole('group', { name: 'Model', exact: true }).first();
  await model.getByRole('button', { name: 'Advanced model settings' }).click();
  await model.getByRole('checkbox', { name: 'off', exact: true }).check();
  await model.getByRole('textbox', { name: 'off', exact: true }).clear();
  await model.getByRole('textbox', { name: 'high', exact: true }).fill('ultra');
  await protocol.selectOption('google-generative-ai');
  await expect(protocol).toHaveValue('google-generative-ai');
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
  expect(saved.models[0]!.thinkingLevels).toEqual({ off: null, high: 'ultra' });
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.setViewportSize({ width: 1440, height: 820 });
  await chooseModel(page, 'GUI Model edited');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Configured from GUI');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-message-role=assistant]')).toHaveText('Mock response', {
    timeout: 60_000,
  });
  expect(mock.requests.at(-1)?.model).toBe('discovered-model');
});
