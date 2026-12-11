# Client Plugins

The Plugins page reads Host entry metadata and applies configuration changes through the existing Profile endpoint. Host acceptance and browser activation are distinct: a failed browser entry reports the saved state and remains retryable. Required entries remain visible; optional built-ins and external entries retain their own enable controls.

The page is a keyed `main` contribution and its sidebar icon uses the same id. Native capability configuration stays in the feature that owns the values. Features register `plugins.row.config`, keyed by the actual runtime entry id. Views receive `view: page | summary`; they retain their own Config mirror, save operation and error handling. No centrally maintained form state or presentation registry exists.

The [public slot contract](src/browser/api.ts), exported as `mini-harness/ui-plugins`, also exposes:

- Optional catalog tabs with current subpage, row/bundle navigation and refresh commands. A detail page returns to its calling tab. Missing row descriptions render the configuration contribution in summary form.
- Add-action menu items, with an actual dismissal command.
- Extra listed items with independent summary and detail occurrences.
- Bundle activation guidance and configuration, keyed by the resolved package name reported by the Host. Different exports of one installed package share a bundle and retain independent entry toggles; unresolved entries remain separate.
- Detail actions, badges and sections receiving the actual row, bundle or item subject.

A real optional `miniPluginOperations` provider supplies `install` and/or `update` as an async progress stream with an abort signal. Catalog tabs receive only the available commands. A request opens the page-owned confirmation with its package, version and exact spec; confirming invokes the provider, displays its progress and refreshes the accepted inventory. Canceling, unloading the page or withdrawing the authority aborts the current request. Updates target an installed `packageName`; the default composition installs no backend or extra controls. Native configuration and plugin enablement continue to use their existing authority.

A row without `plugins.row.config`, or a bundle without `plugins.bundle.config`, renders its associated `settings.section` contributions through the existing `settings.section.view` factory. Association uses the slot descriptor's immutable Loader `ownerId`, compared with actual Host entry IDs. Section IDs and display names can differ from the owning entry. The originating detail page supplies `close`, so the same settings view returns to the right row, bundle or tab without creating another registry.

Settings' built-in plugin section and the Plugins catalog share the accepted plugin projection and the one in-flight enable operation. Local tabs, detail navigation, popovers and feedback belong to the corresponding view occurrence. Withdrawing a selected catalog tab clears its subpage even when a new registration reuses its textual ID. Leaving the Plugins page also clears the tab subpage. Unloading a selected main panel chooses the actual primary main contribution or the first remaining panel.

[Plugin browser tests](../../../test/browser/plugins.spec.ts) cover configuration identity, failure/retry, dependency disposal, panel replacement, plugin unload, multi-export package identity, settings-only configuration fallback, confirmed operations and capability withdrawal. [UI Layout](../ui-layout/README.md) owns main navigation, dialog and tab lifetimes.
