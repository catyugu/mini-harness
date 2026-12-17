# plugin-configuration

English | [中文](README.zh.md)

Describes the versioned read, write and restore requests for a plugin's configuration. Settings chooses the target and authorizes a write; this package owns the wire contract and the client editor.

- Node and Browser: `@catyugu/mini-harness/plugin-configuration/shared` (`ConfigSnapshotSchema`, `ConfigSnapshot`).

- Browser: `@catyugu/mini-harness/plugin-configuration/client` (`clientConfig`, `SettingsFormModel`).

`miniConfig.resolve(entryId)` follows a Host Entry independently of the browser roster and Settings dialog. Removing the owner publishes absence; editing a value updates its source. `clientConfig` validates against the shared schema and keeps current, inherited and authored values separate. Save with the accepted version. See [Settings](../../settings/README.md).
