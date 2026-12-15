# Plugin Manager

Plugin Manager is an optional Web plugin. It displays a Profile's entries, Cordis activation errors, service dependencies and available configuration views. Package installation and removal use the Profile's npm project. Enablement and configuration edits go through the Profile owner.

The Web bundle loads `@catyugu/mini-harness/plugins/ui-plugins` as `plugins`. Set `disabled: true` on that ID to remove the management page and its endpoints. The Loader and Web Server continue to run independently.

## Configuration views

A plugin registers its own controls through [Settings](../../settings/README.md#contributing-controls). The Plugins page contains all declared entries, with configuration views where available. Contributions to `settings.section` appear only in Settings. **Settings → Built-in plugins** lists the built-in entries explicitly selected by the Profile's `toggles` policy. The catalog also exposes switches only for selected entries. Composition requirements are enforced by the Profile independently of switch visibility. Edit scoped entries and any plugin without an active configuration view in [Profile YAML](../../../docs/profiles.md).

The catalog keeps the page-owned row and separate icon layout used by [DSH's PluginManagerPage](https://github.com/deepseek-ai/deepseek-harness/blob/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx). Built-in configuration and local entries share rectangular row backgrounds with 12px horizontal padding while their icon frames retain rounded corners. The Built-in plugins settings list uses the same horizontal inset.

The management endpoints read native Fiber state and configuration schemas. Exported locale dictionaries provide display names, descriptions and icons without activating plugins. See [Plugin packaging](../../../docs/plugins.md) for the metadata contract and [Web App](../../app/web-app/README.md) for browser resources.
