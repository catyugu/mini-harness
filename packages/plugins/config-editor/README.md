# config-editor

English | [中文](README.zh.md)

Describes the versioned read, write and restore requests for a plugin's configuration. Settings chooses the target and authorizes a write; this package owns the wire contract and the client editor.

- Node and Browser: `@catyugu/mini-harness/config-editor/shared` (`ConfigSnapshotSchema`, `ConfigSnapshot`).

- Browser: `@catyugu/mini-harness/config-editor/client` (`clientConfig`, `SettingsFormModel`).

`miniConfig.resolve(entryId)` follows a Host Entry independently of the browser roster and Settings dialog. Removing the owner publishes absence; editing a value updates its source. `clientConfig` validates against the shared schema and keeps current, inherited and authored values separate. The editor loads with the remote service and saves with the requested layer’s version, not another layer’s published version. Reverting a field does not author an override; explicitly restoring it removes its override. A form draft belongs to its model: closing one subscriber keeps other views’ edits; the last unsubscribe or owner shutdown discards it. See [Settings](../../settings/README.md). For a numeric control, spread `actions.number(field, limits)` into the field and supply its localized label. The form owns the value and stable edit/reset handlers.
