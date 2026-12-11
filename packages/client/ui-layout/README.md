# UI Layout

Layout owns the three-column frame, main-panel selection, resizing, responsive drawers and modal layers. Features own their titles and content. Sidebar, keyed main and rightbar are complete replacement positions; every panel uses the same `main` path.

## Composition

Import [`mini-harness/ui-layout`](src/browser/api.ts) for the public contracts. Register a `main` view with a stable key and a `sidebar.panellist` icon with the same id. Navigation takes its localized title and optional accessible label from the icon registration metadata. `miniPages.open(id)` selects that panel; `open()` returns to the conversation. There is no separate page registration or title service.

The frame mounts replaceable `shell.leading` and `shell.bottom` single positions, the `shell.overlay` list and the contextual `shell.quota-notice` chain. Leading and bottom regions use priority replacement and restore the lower contribution when an override unloads. A notice is optional and does not imply any account or balance feature. The native sidebar owns brand, new-session, workspace, settings and footer positions. Its panel icon and trailing factories render contributions by matching id. Optional panel actions receive current entries, open, pin/unpin and dismissal commands; the default composition adds no More menu.

A main occurrence starts on its first visit and remains mounted while inactive, preserving view-local scroll, drafts and disclosures. Registry withdrawal removes it and returns selection to the conversation if necessary. A replacement contribution has its own lifetime. The frame's focus and keyboard handling also works when a complete replacement supplies none of the native panel buttons.

The native leading region keeps navigation and the workspace-panel opener reachable when the default main contribution is unavailable. It reads existing main-slot availability and uses the same layout and tab commands; it does not create a conversation or own workspace data.

## Workspace tabs

`miniTabs` owns workspace/type/key identities, selection, order, open state and persistent descriptors. Type registration contains the title and optional persistence codec; body and title presentation use `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`, keyed by the same type. A custom title is optional. Register a renderer with its concrete `RightTabViewProps<T>` and erase the component's payload type only at the keyed registration boundary: the registered type and codec own that association. Do not assert unvalidated network data inside the view.

A renderer receives `data`, `workspaceId`, `active`, the occurrence signal and the actual root/session scope. Workspace browsing is available before a conversation exists, so these positions accept root as well as session scope. No artificial Session ID represents an empty workspace. Independent content can use explicit session scope without reading the globally selected model.

Opening the same identity selects its existing tab. A lifetime signal makes a temporary tab. Otherwise an opted-in codec saves a JSON resource descriptor and validates it on restoration. Keep resource contents in the feature's resource provider. Hidden tabs retain their views; `active` changes control resource activity through the committed owner observable. Closing a tab aborts it. Workspace switching releases the previous workspace's views; unavailable plugin types retain restorable descriptors, and re-registration restores them. Deleting a workspace prunes its stored state.

The native rightbar provides a session-content position, guide chain, keyed guide cards and per-tab menu items. A guide card's registration owns one `open(workspaceId)` command, shared by its view and optional guide actions. The guide's pin state is local presentation state; no second card registry exists.

## Dialogs and geometry

`miniDialogs.create(title, View)` owns a dialog request and returns `open`, `close` and early disposal. `miniDialogs.confirm(message, {signal, title, confirmLabel})` settles false on cancellation or lifetime end. Both render through `shell.overlay`; replacing or unloading the owner releases pending views. Callers keep their own domain transaction and settlement semantics.

[`layout.ts`](src/browser/layout.ts) owns width preferences, navigation collapse and drawer behavior. Desktop navigation starts at 340 CSS pixels and resizes from 280 to 380 pixels. The right panel yields space to the main area and becomes a modal drawer when columns no longer fit. Keyboard resizing, focus return and touch navigation share that state owner. Browser visual-viewport height and safe-area CSS keep the frame usable with a soft keyboard.

## Verification

[Plugin browser scenarios](../../../test/browser/plugins.spec.ts) replace all three panels, restore them, and verify plugin removal and retained drafts. [Navigation](../../../test/browser/navigation.spec.ts) covers workspace/session trees and bulk actions. [Files](../../../test/browser/files.spec.ts) covers tab identities, restoration, resources and responsive geometry. The [browser panel example](../../../docs/examples/browser-panel/web.tsx) demonstrates direct main and settings contributions plus dialog requests. [UI Slots](../ui-slots/README.md) owns composition semantics.
