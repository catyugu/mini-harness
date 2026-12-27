# UI Primitives

English | [中文](README.zh.md)

Import shared React controls from `@catyugu/mini-harness/ui-primitives`. They receive data, translated labels and actions through props. They do not query Cordis services, register contributions or persist feature state. In a plugin, pass localized labels rather than the sample literals:

```tsx
import { Button, Menu } from '@catyugu/mini-harness/ui-primitives';
import { useState } from 'react';

export function Choices({ choose }: { choose(id: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <Menu
      open={open}
      label="Actions"
      onClose={() => setOpen(false)}
      autoFocus
      anchor={
        <Button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          Actions
        </Button>
      }
      items={[{ id: 'copy', label: 'Copy' }]}
      onSelect={choose}
    />
  );
}
```

## Choosing controls

- Use `Input` and `Select` for native form controls. They share sizing and focus styles. Browsers with customizable select support also apply the theme to the picker.
- `Button` supports `primary`, `ghost`, `outline` and `toolbar`. Give icon-only actions a localized `label`. Keep native focus and form semantics. For `IconSource`, pass a symbol name or inline `path` with optional `viewBox`. Use `Icon` for actions and `FileTypeIcon` for file entities.
- `Menu` owns anchored presentation, keyboard navigation and focus return. Supply the open state, entries and selection. `MenuSurface` provides chrome alone. Use `SegmentedControl` for a controlled set of panels.
- `Modal` uses the native dialog layer. Provide `open`, `onClose` and optionally `data-modal-autofocus`. `headless` replaces content without losing modality. `DisclosureRow` mounts its body only while expanded.
- Use `ChoiceField` for a controlled settings list. For a custom trigger, spread `useListbox()` outputs `menu` on `Menu` and `trigger` on the opening button.
- `ConfigField` and `SettingsForm` display controlled values and commands from [UI Runtime](../ui-runtime/README.md). The registration owns the draft and transaction, not the fields. Use `numberFieldProps` to present numeric limits and a draft value; reset controls stay with the caller.

## Rendering content

`MarkdownText` renders tokens as React elements and keeps committed streaming blocks stable. Raw HTML stays literal. Executable and data links are rejected, remote images omitted, and math uses KaTeX with trust disabled. The feature supplies workspace-link behavior and owned image data. `CodeBlock` and `DiffBlock` preserve whitespace; copying code excludes visual gutters. Use `useMarkdownLabels(t)` for localized Markdown controls. A `CodeBlock` can limit displayed lines with `limit: { lines, notice }`; its copy action still uses the original text. `overlaySurface` shares the visual treatment of `MenuSurface`. A native popover using it still owns its positioning, dimensions and typography. `MetaText` gives supporting text a muted visual treatment without assigning an ARIA role.

Use [Theme](../../ui-theme/README.md) tokens. Keep feature geometry local and check keyboard access, long translated labels, reduced motion and narrow screens.
