# Settings

Provides the Settings dialog, contribution registry and the route for Profile edits. The Profile configuration service owns committed values, validation and reconciliation.

## Activation and public API

The Web bundle enables `mini-harness/plugins/ui-settings` as `settings`. Its server half injects `harnessProfile` and `harnessRoutes`. Its browser half injects `miniLayout` and `miniSlots`. See the [Web bundle](../../profiles/web.yml).

Browser plugins import [`mini-harness/ui-settings`](src/browser/api.ts):

| Service                | Contract                                                          |
| ---------------------- | ----------------------------------------------------------------- |
| `miniSettings`         | Open the dialog by section ID and observe closure.                |
| `miniSettingsRegistry` | Define sections and register controls or plugin-detail renderers. |

`PATCH /api/settings` forwards a Profile edit and returns the accepted browser composition. UI Gateway owns the per-entry browser configuration endpoint. Plugin Manager owns the plugin catalog. See [UI Gateway](../web/ui-gateway/README.md) and [Plugin Manager](../plugins/plugins/README.md).

## Contributing controls

Use `miniSettingsRegistry.register(owner, contribution, configuration)` directly; the calling Fiber owns the registration. `owner` is the browser Entry ID from `browserPluginId(ctx)`; `configuration` normally comes from `browserPluginSettings(ctx)`. The [Task notes example](../../docs/examples/task-notes/web.tsx) is a complete, build-checked contribution, and the [settings cookbook](../../docs/cookbook/adding-a-settings-page.md) explains its setup.

Define a page with `registerSection({ id, title, icon, order })`. The defining Entry owns that ID and its navigation metadata for the given lifetime. Its returned updater can change the label, icon or order while preserving the section's identity and mounted controls. Settings defines `general`.

Contributions reference `sectionId`, have their own owner-local ID, and optionally specify an order within the section. The registry shows a section when its definition and at least one contribution are present. Definitions and contributions can arrive in either order.

The `View` component receives `SettingsContext` with its contribution signal and configuration. Use `useSettingsField(context, field)` from `mini-harness/ui-settings/field` for a string setting, or read with `useSyncExternalStore(configuration.subscribe, read)` and write through `configuration.patch`. The hook reads the accepted value, exposes pending writes and errors, and does not maintain a second copy of the committed setting.

Use `miniSettingsRegistry.registerPlugin(browserPluginId(ctx), View)` to own the configuration area on the Entry's Plugins page. The component receives the view's abort signal and renders the whole configuration area. It owns the controls, layout and save interaction. Declare styles with the browser resources and use `browserPluginSettings(ctx)` for validated writes. The [Subagents configuration view](../subagents/src/browser/configuration.tsx) is an example.

## Lifetime and configuration ownership

Normal section renderers live until their contribution is removed, including while the dialog is closed. Their contribution signal aborts on removal; React view failures are isolated by the view boundary. Plugin-detail renderers have shorter lifetimes tied to the displayed detail and are aborted when that view closes or their registration disappears. Attach requests and subscriptions to the signal appropriate to the displayed content.

Entry identity, enablement, live updates, scoped composition and persistence are governed by [Profiles](../../docs/profiles.md). Unloading Settings removes its routes, projections, controls and dialog contributions.

## Verification

[Profile tests](../../test/system/profiles.test.ts) cover layer composition and persistence. [Plugin lifecycle tests](../../test/plugins/lifecycle.test.ts) cover reconciliation and rollback; [Settings browser tests](../../test/browser/settings.spec.ts) cover live updates, persistence and responsive navigation.
