# Settings and configuration

English | [中文](README.zh.md)

[Profile](../../docs/profiles.md) is the only configuration writer. The Host exposes the editor; the browser dialog consumes the same public mirror as other plugins. Closing the dialog does not stop configuration delivery.

## Editing one Entry

In `Config`, mark public properties `x-public: true` and editable ones `x-editable: true`. `publicConfigSchema` marks all properties of an explicitly public object with both flags. Never put secrets there.

- `GET /api/settings/plugins/:id` selects `profile` or `home`. Distinguish evaluated `config`, effective `inherited` without this override (possibly null), authored `override`, `version`, `editable` and the optional `reason`. A higher layer or inactive owner may prevent edits.
- `PUT` submits the version and complete editable subset. Omitted editable fields are removed; private and read-only fields survive. `DELETE` uses the version to remove the override and restore inheritance. Both check the Entry version, reconcile and persist in one transaction. Failed activation or persistence rolls back the runtime.
- `PATCH /api/settings` changes composition, not individual fields.

## Browser contributions

Create `clientConfig` from `@catyugu/mini-harness/ui-runtime` at setup, passing the Host Entry ID when it differs. Give the registration's `store` a `SettingsFormModel`. The first edit captures the version. External changes do not overwrite a draft; a stale save reports a conflict. `SettingsForm` discards uncommitted changes on unmount. See [adding a settings page](../../docs/cookbook/adding-a-settings-page.md).

Use `settings.section` with `settings.section.view` for a page, `settings.general.item` for General, or `settings.plugin` keyed by Entry ID for per-plugin forms. Only the active page mounts. Changing language preserves the current page and draft. The `locale` preference is stored in Harness Home's `cordis.patch.yml` across Profiles. See [Locale](../client/locale/README.md).
