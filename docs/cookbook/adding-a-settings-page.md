# Add plugin settings

Use the native Entry Config schema as the source of truth. Register a plugin-owned browser configuration view with `miniSettingsRegistry.registerPlugin(browserPluginId(ctx), View)` for the Plugins page, or contribute controls to a Settings section. The renderer owns all controls, layout and save behavior; the schema validates writes.

## 1. Define and validate configuration

The [Greeting service](../examples/greeting-service/plugin.ts) defines a prefix with `defineConfig` from `mini-harness/configuration`. [Task notes](../examples/task-notes/plugin.ts) adds a label with a default and a refinement that rejects blank strings. Native schema validation supplies the effective config before activation.

Read the validated `config` argument in `apply`. Plugins that handle `internal/update` in place can read their Fiber's effective configuration when they need the current value. See [Plugin API](../../packages/plugins/plugin-api/README.md) for configuration contracts.

## 2. Bind a custom control

The [Task notes browser entry](../examples/task-notes/web.tsx) injects `miniSettingsRegistry` and imports shared controls. It obtains its identity with `browserPluginId(ctx)` and its Entry configuration with `browserPluginSettings<Config>(ctx)` from `mini-harness/ui-runtime/plugin-settings`.

Define a section with `registerSection` for your browser Entry lifetime or use an existing section ID such as `general`. Register a `SettingsContribution` with that `sectionId` directly on the registry. The contribution captures its own configuration editor; `View({ signal })` uses `useSettingsField(configuration, signal, 'label')` from `mini-harness/ui-settings/field`. The hook reads the accepted value, writes through the configuration owner, and exposes pending status and validation errors. Use primitives for controls and field layout, and the render context's signal for additional listeners.

## 3. Enable and verify the example

Build and activate Task notes with its `module` and `browser` entries paired under one ID. Open **Settings → Task notes** and change **Task note label**. New notes should use the accepted value without restarting the plugin. When you enter a blank label, Settings should show the validation error and keep the last accepted value. Reload to check that it persists. Disable the plugin to confirm its contribution disappears. See the [Task notes setup](../examples/task-notes/README.md).

The Profile composition path reconciles changes before the Host persists its user layer. A settings renderer does not own another preference file. Store service credentials with `harnessPluginSecrets`; browser entries receive their config, so secrets do not belong in those fields.

[Settings](../../packages/settings/README.md) documents registration and binding lifetimes. [Profiles](../profiles.md) owns layer precedence and `live` declarations; [live-settings tests](../../test/system/live-settings.test.ts) cover update behavior.
