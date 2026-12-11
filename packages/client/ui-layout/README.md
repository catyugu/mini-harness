# UI Layout

Layout owns the three-column frame, main-panel selection, resizing, responsive drawers and modal layers. Features own their titles and content. Sidebar, keyed main and rightbar are complete replacement positions; every panel uses the same `main` path.

## Composition

Import [`mini-harness/ui-layout`](src/browser/api.ts) for the public contracts. Register a `main` view with a stable key and a `sidebar.panellist` icon with the same id. Navigation takes its localized title and optional accessible label from the icon registration metadata. `miniPages.open(id)` selects that panel; `open()` selects an existing contribution whose metadata has `primary: true`, or the first available main contribution. The service snapshot is the actual selected key, or undefined only when no main contribution is available. It alone owns selection intent: late startup of a primary contribution replaces the provisional default until the user selects a page, replacing the selected key preserves navigation even if the replacement supplies no metadata, and withdrawing the key resolves an available default. There is no separate page registration or title service.

The frame mounts replaceable `shell.leading` and `shell.bottom` single positions, the `shell.overlay` list. A separate notice host owns the contextual `shell.quota-notice` chain. Leading and bottom regions use priority replacement and restore the lower contribution when an override unloads. A notice is optional and does not imply any account or balance feature. The native sidebar owns brand, new-session, workspace, settings and footer positions. Its panel icon and trailing factories render contributions by matching id. Optional panel actions receive current entries, open, pin/unpin and dismissal commands; the default composition adds no More menu.

A main occurrence starts on its first visit and remains mounted while inactive, preserving view-local scroll, drafts and disclosures. Registry withdrawal removes it and clears the withdrawn selection and resolves the available primary panel. A replacement contribution has its own lifetime. The frame's focus and keyboard handling also works when a complete replacement supplies none of the native panel buttons.

The native leading region keeps navigation and the workspace-panel opener reachable on pages without embedded layout controls. CSS collapses this fallback when the active main already contains the native controls. Focus restoration targets a connected, visible control in the current page; hidden retained pages do not receive focus. Both presentations use the same layout and tab commands and do not own workspace data.

## Workspace tabs

`miniTabs` owns workspace/type/key identities, selection, order, open state and persistent descriptors. Type registration contains the title and optional persistence codec; body and title presentation use `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`, keyed by the same type. A custom title is optional. Register a renderer with its concrete `RightTabViewProps<T>` and erase the component's payload type only at the keyed registration boundary: the registered type and codec own that association. Do not assert unvalidated network data inside the view.

A renderer receives `id`, `type`, `resourceKey`, `data`, `workspaceId`, `active`, `visible`, the current `sidebar` geometry, `navigation.revision`, record-bound `actions`, `recordSignal`, the occurrence signal and the actual root/session scope. Workspace browsing is available before a conversation exists, so these positions accept root as well as session scope. No artificial Session ID represents an empty workspace. Independent content can use explicit session scope without reading the globally selected model.

Opening the same workspace/type/key identity updates its data and persistence descriptor and increases `navigation.revision`, including repeated navigation with equal data. A supplied lifetime makes the current resource temporary; reopening replaces that caller lifetime. Otherwise the type's codec validates a saved JSON descriptor on restoration. Keep resource contents in the feature's resource provider. `recordSignal` ends when the record is closed, its workspace is deleted, or its type unloads; hiding, switching workspace and view replacement only end occurrence lifetimes. Unavailable plugin types retain restorable descriptors.

Actions belong to that record's workspace. `actions.open(target, input)` takes the typed opener returned by `miniTabs.register`, and supplies the origin workspace. `close` and `select` never target a later global selection. `bindCommands({refresh}, signal)` installs an occurrence-owned command binding; the latest live binding wins, and releasing it restores the preceding binding. The optional `actions.refresh` is present only while an actual refresh command is bound.

`rightbar.session` receives the real `active` and `sidebar` presentation plus `retainTab(id, signal)`. A hold keeps that tab's body and its workspace occurrence mounted when another workspace becomes current. Release it when background work finishes; the supplied signal also releases it. Tabs without holds release their views on a workspace switch while their record lifetimes remain intact.

A tab type can declare `guide: {providerId, entries}`. Each entry has a stable `id`, localized `title`, optional `description` and `icon`, and its real `open(workspaceId)` command. Several entries can share a provider. The `sidebar.right.tab.guide.entry` renderer is keyed by provider and receives `entryId`, the tab `kind`, resolved title/description, geometry and the bound `open()` command. Missing or unloaded renderers use the owner's standard card; entries remain in the one tab-type catalogue. Guide actions use the same entries and commands, with local pin state.

## Notices

`miniNotices.show({code, message})` creates one frame-wide request and returns its `dismiss` and `keepOpen` handle. A hold prevents later requests from replacing the live notice; it does not create a replay queue. Release holds on the contributing view's lifetime. Dismissal clears that request's holds, and stale handles cannot dismiss a later request. The caller supplies the failure code explicitly.

The `shell.quota-notice` chain receives `code`, localized `message`, `dismiss` and `keepOpen`. With no match, its owner shows the shared timed Toast. A request survives the originating panel closing. Toast owns display timing; the notice owner owns replacement and dismissal. Nothing in this contract adds an account or balance service.

## Dialogs and geometry

`miniDialogs.create(title, View)` owns a dialog request and returns `open`, `close` and early disposal. `miniDialogs.confirm(message, {signal, title, confirmLabel})` settles false on cancellation or lifetime end. Both render through `shell.overlay`; replacing or unloading the owner releases pending views. Callers keep their own domain transaction and settlement semantics.

[`layout.ts`](src/browser/layout.ts) owns width preferences, navigation collapse and drawer behavior. Desktop navigation starts at 340 CSS pixels and resizes from 280 to 380 pixels. The right panel yields space to the main area and becomes a modal drawer when columns no longer fit. Keyboard resizing, focus return and touch navigation share that state owner. Browser visual-viewport height and safe-area CSS keep the frame usable with a soft keyboard. An actually empty sidebar or rightbar, including a winning component returning null, removes its whole column and resize handle through CSS. Content removal closes an existing modal through the same layout commands and restores focus; it creates no availability store.

## Verification

[Plugin browser scenarios](../../../test/browser/plugins.spec.ts) replace all three panels, restore them, and verify plugin removal and retained drafts. [Navigation](../../../test/browser/navigation.spec.ts) covers workspace/session trees and bulk actions. [Files](../../../test/browser/files.spec.ts) covers tab identities, restoration, resources and responsive geometry. The [browser panel example](../../../docs/examples/browser-panel/web.tsx) demonstrates direct main and settings contributions plus dialog requests. [UI Slots](../ui-slots/README.md) owns composition semantics.
