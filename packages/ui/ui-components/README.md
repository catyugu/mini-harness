# UI Components

Shared native DOM controls and icons. Components do not read Cordis or feature services. Import the controls you need from `mini-harness/ui-components`:

```ts
import { button, field } from 'mini-harness/ui-components';

const input = document.createElement('input');
const name = field('Name', input);
const save = button('Save', 'primary');
```

Mount nodes through a page, dialog or slot contribution. The caller owns business values, event handlers and view lifetime. Component behavior that requires a lifetime (such as a popover or overflowing action group) accepts the caller's AbortSignal.

## Component families

| Family        | Controls and styles                                             |
| ------------- | --------------------------------------------------------------- |
| Button        | `button`, `iconButton`, `setIconButtonContent`                  |
| Field         | `field`, `toggle`, `saveToggle`, `bindFormSubmit`, `ui-input`   |
| Selection     | `choicePicker`, `ui-option`, `ui-list-row`                      |
| Dialog        | `dialog`, `confirmAction`, `closeOnBackdrop`                    |
| Disclosure    | `disclosurePane`, `recordRow`, `ui-card`, `ui-pane-list`        |
| Popover       | `bindPopover`, `positionFloating`, `ui-popover`                 |
| Actions       | `overflowActions`, `ui-actions`                                 |
| Feedback      | `status`, `ui-status-dot`                                       |
| Code          | `diffBlock`, `code-block`                                       |
| Icons and DOM | `icon`, `fileLabel`, `fromMarkup`, `required`, `scopedElements` |

Buttons share the normal control size; set `data-size="compact"` for compact controls. Icon buttons also accept `data-variant="primary"` for a filled action. The component stylesheet owns its geometry, states and responsive behavior. Use the [Theme](../ui-theme/README.md) semantic tokens and native layout classes. Feature layouts can supply arbitrary native elements and their own local styles. See [UI design rules](../../../docs/code-style/ui-design.md).

The `core:components` Entry in the [Web Profile](../../../profiles/web.yml) loads component styles and hydrates markup icons for mounted views. It provides no component service; functions are ordinary browser-safe imports. The observer follows the Entry lifetime. [UI Slots](../ui-slots/README.md) manages contribution lifetime separately.
