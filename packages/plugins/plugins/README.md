# Plugin Manager

English | [中文](README.zh.md)

The optional Web entry `plugins` loads `@catyugu/mini-harness/plugins/ui-plugins`. It reports activation errors, dependencies, configuration views and available local packages. Set `disabled: true` to withdraw the page and endpoints without disabling the Loader or Web server.

## Where controls appear

Plugins lists external entries and built-ins with an active keyed `settings.plugin` view. A `settings.section` contribution belongs to Settings only. Settings → Built-in plugins lists all declared built-ins; only entries selected by `toggles` receive switches. Every external entry has a switch on the Plugins page. Switches reflect the current Profile, not pending edits. Closing a view does not cancel a toggle. Profile requirements still apply when a switch is hidden.

The manager reads Fiber state and public schemas; exported dictionaries and icons supply metadata without activating the plugin. Use [Settings](../../settings/README.md) for controls, the [Profile](../../../docs/profiles.md) for scoped edits and its npm project for installation. All configuration changes go through the Profile owner.
