# Add plugin settings

English | [中文](adding-a-settings-page.zh.md)

Follow the [Task notes project](../../examples/task-notes/README.md). Use one schema for Host validation, public fields and Client types. A page edits a Profile entry; it does not own another configuration file.

## Expose only editable fields

The [shared schema](../../examples/task-notes/src/shared.ts) wraps a TypeBox object with `publicConfigSchema` from `@catyugu/mini-harness/platform/config`. Pass it to `defineConfig` on the Host. Annotate fields separately when some are private or read-only. Never expose credentials. `apply(ctx, config)` receives the validated value. An in-place update handler can read `ctx.fiber.effectiveConfig`.

## Bind a form once

In [browser setup](../../examples/task-notes/src/web.tsx), call `clientConfig(ctx, ConfigSchema)` from `@catyugu/mini-harness/ui-runtime`. Supply `entryId` and `target` explicitly when editing another owner or Harness Home. Create one `SettingsFormModel` with field specs and the Fiber signal. Share it through `store` so the component receives `useStore`, `actions` and locale helpers.

Use `settings.section` for a page, `settings.general.item` for a preference with a stable ID or `settings.plugin` with `key: config.id` for an entry. Bind optional outlets with `miniSlots.inject`. `SettingsForm` presents actions and feedback. `ConfigField` displays text, validation, overrides and reset actions. Neither owns persistence.

## Check conflicts and restore

The first edit captures the accepted version. Saving applies only staged changes to the authored override. Resetting a field removes its override. A stale save preserves the draft; successful save or restore clears it. Leaving the form discards it. Verify persistence after reload, inherited values after reset, draft survival across a language switch, and removal of the page on disable. See [Settings](../../packages/settings/README.md).
