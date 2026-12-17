# Add plugin settings

English | [中文](adding-a-settings-page.zh.md)

Follow the [Task notes project](../../examples/task-notes/README.md). Share only the public fields with the Client. A page edits a Profile entry; it does not own another configuration file.

## Separate visibility from editing

In the [shared schema](../../examples/task-notes/src/shared.ts), `author` has `x-public: true` and is read-only. Only `label` also has `x-editable: true`. Both flags apply to the entire top-level value. A field without `x-public: true` stays private even if marked editable.

The [Host](../../examples/task-notes/src/plugin.ts) adds the private `credentialKey` before calling `defineConfig` from `@catyugu/mini-harness/plugin-config`. Keep private defaults out of the browser bundle and credentials in plugin secrets. See `modules/plugin-config/defineConfig`. Use `publicConfigSchema` only if every field is public and editable. Read the accepted value in `apply(ctx, config)` or `ctx.fiber.effectiveConfig`.

## Bind a form once

In [browser setup](../../examples/task-notes/src/web.tsx), call `clientConfig(ctx, ConfigSchema)` from `@catyugu/mini-harness/plugin-configuration/client`. Supply `entryId` and `target` explicitly when editing another owner or Harness Home. Create one `SettingsFormModel` with field specs and the Fiber signal. Share it through `store` so the component receives `useStore`, `actions` and locale helpers.

Use `settings.section` for a page, `settings.general.item` for a preference with a stable ID or `settings.plugin` with `key: config.id` for an entry. Bind optional outlets with `miniSlots.inject`. `SettingsForm` presents actions and feedback. `ConfigField` displays text, validation, overrides and reset actions. Neither owns persistence.

## Check conflicts and restore

The first edit captures the accepted version. Saving applies only staged changes to the authored override. Resetting a field removes its override. A stale save preserves the draft; successful save or restore clears it. Leaving the form discards it. Verify persistence after reload, inherited values after reset, draft survival across a language switch, and removal of the page on disable. See [Settings](../../packages/settings/README.md).

Look up `plugins/<id>/config` in Inspect. An editable field’s `writeTargets` lists the layers its declaration allows, not an authorization for this request. Without `x-config-target` either `home` or `profile` is valid; saving to a forbidden layer must fail without changing the other layer.
