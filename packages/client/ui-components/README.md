# UI Components

Shared React controls, native CSS and icons. Components receive values and callbacks; Cordis and feature services own business state. Import controls from `mini-harness/ui-components`.

| Family         | Controls                                                               |
| -------------- | ---------------------------------------------------------------------- |
| Actions        | `Button`, `IconButton`, `ActionButton`, `OverflowActions`              |
| Forms          | `Field`, `ConfigurationForm`, `Select`, `SelectField`                  |
| Selection      | `optionIndex`, `ui-option`, `ui-list-row`                              |
| Dialogs        | `ModalDialog`, `openModal`, `trapTab`                                  |
| Disclosure     | `DisclosureRow`, `PanelHeader`, `ui-record`, `ui-card`, `ui-pane-list` |
| Popovers       | `usePopover`, `bindPopover`, `ui-popover`                              |
| Icons and code | `Icon`, `FileTypeIcon`, `icon`, `DiffBlock`, `code-block`              |

`Field` associates its label with one input or control child, preserving an existing ID or assigning a stable one. Its `layout` is `stack`, `wide`, or `compact`; descriptions use secondary text. `ConfigurationForm` retains the version belonging to its unsaved draft and replaces that draft only after an accepted save or restore.

```tsx
<Field label="Language">
  <Select
    signal={signal}
    label="Language"
    name="language"
    defaultValue="en"
    options={[
      { value: 'en', label: 'English' },
      { value: 'zh', label: '中文' },
    ]}
  />
</Field>
```

`Select` supports either a controlled `value` and `onChange`, or `defaultValue` with an optional change callback. A named control contributes its accepted value to `FormData`; disabled controls, including controls in a disabled fieldset, are excluded. Options may be disabled. Busy controls cannot open or commit a selection. `SelectField` adds asynchronous saving and localized error feedback while retaining the accepted value if saving fails.

The selector uses a native popover, an accessible combobox trigger and listbox options. Arrows, Home, End and typeahead navigate enabled options; Enter selects; Escape and Tab close with predictable focus. Model search and prompt completion use the same `optionIndex` navigation primitive. Native CSS anchor positioning follows scrolling and container movement and flips at viewport edges. JavaScript owns dismissal, focus and abort cleanup; it does not poll popup geometry each animation frame. `OverflowActions` still measures which controls fit because that is a distinct content decision, and preserves their DOM identity when they move into its popup.

`DisclosureRow` renders native `details` and `summary` with the shared chevron. `PanelHeader` supplies a heading, optional description and actions. Button variants consume the same size and theme tokens; `data-size="compact"` opts into compact controls. The `core:components` web entry owns these styles. Use the [Theme](../ui-theme/README.md) tokens and [UI design rules](../../../docs/code-style/ui-design.md).

## File icons

`FileTypeIcon({path,kind,className})` uses `kind: 'file' | 'directory' | 'directory-open'` and defaults to `file`. The pinned Symbols 0.0.25 manifest and all SVGs are bundled locally with their MIT license. Resolution normalizes Windows and POSIX basenames and case, checks complete filenames before the longest matching compound extension, and uses the upstream document/folder fallback. User paths select an existing manifest entry; they never become an asset URL. The adapter neither maintains a second extension dictionary nor loads the VS Code extension. See [third-party notices](../../../THIRD_PARTY_NOTICES.md).

The exact upstream assets total 1,431,545 bytes (436,769 bytes when the SVGs are concatenated and gzip compressed); the manifest is 67,512 bytes. These assets are reported separately from handwritten client TypeScript and CSS. The existing build asset copier includes the manifest, SVGs and license in the published package.
