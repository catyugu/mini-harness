# Client Settings

Settings owns modal visibility, the selected section and onboarding navigation. Features own configuration values, validation and writes. The shell reads section identity, order and localized metadata directly from `miniSlots`; it has no parallel section registry.

Register a `settings.section` list contribution with an id and `{title, icon?}` metadata. `miniSettings.open(id)` navigates to it. `settings.section.view` renders that same contribution by id in another surface and passes the caller's `close` action. Changing locale changes labels without replacing a form's identity. Sections stay mounted while the modal is open so navigating among them preserves unfinished form input; closing the modal ends those view lifetimes.

The sidebar launcher, notice and trigger, dialog header, actions and close label are independent positions. The notice floats above the launcher at its full width without adding a layout row and is hidden in the narrow sidebar rail. The close label remains accessible text inside the icon button. Empty optional positions add no rows or default product features. `settings.section.icon` addresses the matching section id and falls back to the section's icon metadata.

General Settings hosts ordered `settings.general.group` contributions with required localized `{title}` metadata plus additive items. The Settings owner renders each group heading and card, so contributors provide their controls without a private duplicate heading. The default display, interaction, notifications, data and updates groups own their corresponding item slots. They add no empty card or heading when no feature contributes. Plugin configuration lives in the Plugins owner's `plugins.row.config` and bundle positions; Plugins can reuse the same section factory when its own row or bundle configuration is absent; it associates sections using Loader provenance from `SlotView.ownerId`. Settings maintains no second configuration catalog.

`settings.onboarding` mounts one ordered unfinished contribution. The contribution owns its visible surface and readiness, receives its step id, can complete itself, and can open a real settings section. Launcher contributions may explicitly reopen a step; its owner props indicate this with `explicit`. Removing a contribution withdraws its view and naturally selects the next eligible step.

The [public API](src/browser/api.ts) is also exported as `mini-harness/ui-settings`. The existing settings and plugin browser scenarios cover locale changes, form identity, navigation, plugin withdrawal and focus.
