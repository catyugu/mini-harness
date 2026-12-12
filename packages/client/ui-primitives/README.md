# UI Primitives

Shared React controls, native CSS, icons and DOM geometry utilities. Components do not read Cordis or feature services. Import the controls you need from `mini-harness/ui-primitives`:

```tsx
import { Button } from 'mini-harness/ui-primitives';

export function Actions({ save }: { save(): void }) {
  return (
    <Button variant="primary" onClick={save}>
      Save
    </Button>
  );
}
```

| Family          | Controls and styles                                                                      |
| --------------- | ---------------------------------------------------------------------------------------- |
| Button and icon | `Button` (including icon-only actions), `Icon`, `FileTypeIcon`                           |
| Form            | `ConfigurationForm`, `Switch`, `ui-field`, `ui-input`, native controls                   |
| Selection       | `ChoicePicker`, `DraftChoiceField`, `SelectField`, `Menu`, `MenuItemButton`, `MenuGroup` |
| Dialog          | `ModalDialog`, `openModal`, `trapTab`                                                    |
| Disclosure      | `DisclosureRow`, `ui-record`, `ui-card`, `ui-pane-list`                                  |
| Popover         | `usePopover`, `ui-popover`                                                               |
| Actions         | `OverflowActions`, `ui-actions`                                                          |
| Code            | `DiffBlock`, `code-block`                                                                |

Use native elements and the [Theme](../ui-theme/README.md) semantic tokens. Icon-only buttons use `icon` and a required localized `label`; the `toolbar` variant also accepts ordinary children. Button variants share the normal control size; use `data-size="compact"` for compact controls. Feature views own their own content, event handlers and styles. Use the `miniDialogs` service for confirmations and contributed dialogs. DOM-only renderers such as Markdown use the native `icon` helper. Action groups retain the leading controls that fit and place only the overflowing suffix in a native popover. Resizing preserves the mounted controls and their DOM identity.

The `core:primitives` Entry in the [Web Profile](../../../profiles/web.yml) owns the component styles. [UI Slots](../ui-slots/README.md) manages contribution selection and lifetime. See [UI design rules](../../../docs/code-style/ui-design.md).

Use `PathLabel` for full paths in compact rows and toolbars: it preserves the filename at the trailing edge and exposes the complete path on hover. Use `FileTypeIcon` for file and folder presentation, rather than defining local artwork or extension maps. The curated Catppuccin SVG subset and its MIT license are in [file-icons](src/browser/file-icons/README.md).
