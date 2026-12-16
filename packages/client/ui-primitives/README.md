# UI Primitives

Shared React presentation, controls and content rendering. Components receive text, data and actions through props. They do not import Cordis, read a feature service, register contributions, fetch resources, persist configuration or maintain a cross-view cache.

The implementation follows the applicable components in [DSH ui-primitives at the pinned source](https://github.com/deepseek-ai/deepseek-harness/tree/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-primitives/src/client). Product-specific state remains with the feature that owns it.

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

## Controls and ownership

| Family           | Presentation                                                 | Owner supplies                                                                    |
| ---------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Actions          | `Button`, `Icon`, `Tooltip`                                  | Localized labels, disabled state and callbacks                                    |
| Forms            | `Input`, `Checkbox`, `Switch`, `ConfigField`, `SettingsForm` | Controlled values, validation, draft status and save/discard/restore commands     |
| Menus            | `Menu`, `MenuSurface`, `MenuItemButton`, `MenuGroup`         | Open state, anchor, entries, search or pane content, selection and close commands |
| Dialogs          | `Modal`                                                      | Open state, title, body/footer or headless content and close command              |
| Disclosure       | `DisclosureRow`, `TextShimmer`                               | Open/running state, title, independent header actions and body                    |
| User content     | `UserMessageBubble`, `UserTextRun`, `ReferenceChip`          | Resolved text/reference labels, glyphs and activation callbacks                   |
| Rich content     | `MarkdownText`, `CodeBlock`, `DiffBlock`, `ImagePreview`     | Content, localized chrome, link classification and image source/status labels     |
| Compact metadata | `FileTypeIcon`, `PathLabel`, `StateDot`, `Tag`               | File identity, complete path, resolved state and status text                      |
| Clipboard        | `useClipboardCopy(text)`                                     | Exact current text; pending/success/error feedback stays with the mounted control |

`Button` variants are `primary`, `ghost`, `outline` and `toolbar`; sizes are `md` and `sm`. Icon-only buttons require an explicit localized `label`. Destructive controls use the native `data-danger` attribute. Native element attributes carry focus, form, keyboard and accessibility behavior.

`Icon` uses non-scaling strokes: regular controls use one CSS pixel, and the Appearance controls use the DSH medium weight of 1.3 CSS pixels. File and folder entities use `FileTypeIcon` artwork instead.

`Tooltip` preserves its action element and ref. It follows the pinned DSH border-box measurement and placement: `ResizeObserver` measures the visible bubble, fitting tries the preferred, opposite and perpendicular sides within 12px viewport margins, and resize updates coordinates without another React render. Native `:focus-visible` identifies keyboard focus, consistent with mini-harness focus rings; pointer activation dismisses the bubble and touch does not synthesize hover. The existing message actions need no portal, pinned explanations, delayed triggers or nested tooltip suppression. `Tag` supplies the neutral and danger status treatments used by terminal exit labels.

`SegmentedControl` switches the provider editor between catalog and custom modes. The owner keeps its selected mode, draft panels and busy state. The control supplies tab/panel relationships, roving keyboard focus and an equal-width sliding indicator calculated in CSS without measuring the DOM.

`MenuSurface` supplies shared menu chrome without imposing a positioning or focus strategy. `Menu` uses it with a controlled anchor and native popover/CSS anchor positioning. It supports data entries or owner-rendered children. Data entries with selectedId are checked choices; inline active options use aria-selected without a check mark. Disabled data entries remain focusable so their reason can be read, but cannot activate. Arrow/Home/End navigation, Tab selection, Escape/Shift+Tab dismissal and return focus are shared behavior. The model feature owns its model, thinking and extension panes; menu presentation does not own a second selection registry. Feature toolbars use ordinary Flexbox wrapping.

`Modal` uses the native dialog top layer for modality and return focus. Set `open`, provide `onClose`, and mark a preferred initial control with `data-modal-autofocus`. Use `description` for confirmation text and `footer` for the right-aligned action row, as in DSH's `WorkspaceDialogs`. Its `headless` mode keeps the same modality while allowing settings or media previews to supply their own content. Generic focus traversal is also used by the layout's native mobile drawers.

`DisclosureRow` is controlled. Its body is mounted only while open; independent header accessories are siblings of the toggle button. Activity uses `TextShimmer` with selectable base text and an inert decorative highlight. Motion is disabled when the user requests reduced motion.

`StateDot` uses DSH's three 1.5-second compositor transforms for its ongoing ring. Its element-owned clock writes one negative animation phase, then remains idle after an accepted start; only delayed starts or CSS cancellation trigger bounded recovery-frame sampling. Unmount cancels those frames and listeners. There is no shared loader registry, animation polling, layout read or timer.

Configuration transaction state belongs to [UI Runtime](../ui-runtime/README.md), not to a visual field. `SettingsForm` displays that state and invokes its commands. File fetching, object URLs and cancellation belong to File Preview; full-file copy continues to load the latest complete file through that owner rather than copying a truncated display.

## Content rendering

`MarkdownText` renders Marked tokens directly as React elements. Streaming retains committed block occurrences before a two-block frontier, updates the unfinished tail and uses the same source-offset keys when the final document is parsed. This preserves unchanged heading/code DOM across finalization. Reference definitions and math are resolved by the final parse.

Raw HTML is displayed literally in both streaming and final content, matching the pinned DSH renderer. Markdown-generated formatting, GFM tables and disabled task checkboxes remain supported. Links reject executable and data schemes; ordinary links retain their href and safe new-tab attributes. The owning feature supplies workspace-link classification and navigation. Remote Markdown images remain omitted; already-owned attachment and tool images use `ImagePreview`.

Math is rendered by KaTeX with trust disabled and bounded expansion. Its generated markup is parsed into React elements and style objects, matching DSH while preserving positioning under the client's strict content security policy. Raw source HTML is never inserted. Code copy uses the exact code string; line-number gutters and syntax colors are presentation and do not alter copied text. Code and diff bodies wrap long lines within their own surfaces, preserving authored whitespace and line-number gutters. Wide tables and displayed equations retain horizontal scrolling when needed.

The existing tool protocol exposes text and domain-specific records. Shell/PTY text and generic tool content use `CodeBlock`, with no invented read-window or terminal model. Existing queues are display/cancel queues, so the DSH `InlineEditor` has no editable queue consumer. Existing confirmations do not require an acknowledgement checkbox, so there is no unused `RiskConfirmation` component. Media previews support video playback, original-size images and downloads through their owning feature's headless `Modal`.

## Styles and assets

Every component imports its own CSS Module. Features pass an owned layout class directly when needed and use [Theme](../../ui-theme/README.md) semantic tokens. Shared components do not expose global utility class families. The Web Shell owns their page-lifetime styles, including the KaTeX stylesheet; [UI Slots](../ui-slots/README.md) owns contribution selection and lifetime.

Use `PathLabel` for full paths in compact rows: it preserves the filename at the trailing edge and exposes the complete path on hover. `FileTypeIcon` owns file/folder classification and the curated Catppuccin artwork exception. Its [SVG subset](src/browser/file-icons/) is emitted by Vite as relative, hashed assets; the [MIT notice](THIRD_PARTY_NOTICES.md) ships with the package.
