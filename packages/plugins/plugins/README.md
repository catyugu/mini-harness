# Plugin Manager

Plugin Manager is an optional Web plugin. It displays a Profile's entries, Cordis activation errors, service dependencies and available configuration views. Package installation and removal use the Profile's npm project. Enablement and configuration edits go through the Profile owner.

The Web bundle loads `mini-harness/plugins/ui-plugins` as `plugins`. Set `disabled: true` on that ID to remove the management page and its endpoints. The Loader and Web Gateway continue to run independently.

## Configuration views

A plugin registers its own controls through [Settings](../../settings/README.md#contributing-controls). The Plugins page contains local entries and built-ins with a configuration view. **Settings → Built-in plugins** lists all bundled entries and offers switches for optional entries. The `core:` prefix groups infrastructure entries. Edit scoped entries and any plugin without an active configuration view in [Profile YAML](../../../docs/profiles.md).

The management endpoints read native Fiber state and configuration schemas. Exported locale dictionaries provide display names, descriptions and icons without activating plugins. See [Plugin SDK and packaging](../../../docs/plugins.md) for the metadata contract and [UI Gateway](../../web/ui-gateway/README.md) for browser resources.
