# Client Plugins

The Plugins page reads Host entry metadata and applies configuration changes through the existing Profile endpoint. Host acceptance and browser activation are distinct: a failed browser entry reports the saved state and remains retryable. Required entries remain visible; optional built-ins and external entries retain their own enable controls.

The page is a keyed `main` contribution and its sidebar icon uses the same id. Native capability configuration stays in the feature that owns the values. Features register `plugins.row.config`, keyed by the actual runtime entry id. Views receive `view: page | summary`; they retain their own Config mirror, save operation and error handling. No centrally maintained form state or presentation registry exists.

The [public slot contract](src/browser/api.ts), exported as `mini-harness/ui-plugins`, also exposes:

- Optional catalog tabs with current subpage, row/bundle navigation and refresh commands. A detail page returns to its calling tab. Missing row descriptions render the configuration contribution in summary form.
- Add-action menu items, with an actual dismissal command.
- Extra listed items with independent summary and detail occurrences.
- Bundle activation guidance and configuration, keyed by the module identity reported by the Host. Entries sharing that module form one bundle.
- Detail actions, badges and sections receiving the actual row, bundle or item subject.

The shell creates no installation or authentication backend. A contributed tab owns such a capability and uses the page's navigation for its UI. The default composition adds none of those optional controls. Native configuration and plugin enablement continue to use their existing authority.

Settings' built-in plugin section and the Plugins catalog share the accepted plugin projection and the one in-flight enable operation. Local tabs, detail navigation, popovers and feedback belong to the corresponding view occurrence. Unloading a contribution removes its settings row and view; unloading a selected main panel returns to the conversation.

[Plugin browser tests](../../../test/browser/plugins.spec.ts) cover configuration identity, failure/retry, dependency disposal, panel replacement and plugin unload. [UI Layout](../ui-layout/README.md) owns main navigation, dialog and tab lifetimes.
