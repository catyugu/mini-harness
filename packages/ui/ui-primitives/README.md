# UI Primitives

Provides shared browser controls, icons and the internal Markdown renderer used by feature views. It owns presentation helpers and their base styles. Layout owns placement, Theme owns visual tokens, and each caller owns the state and event handlers of its controls.

## Using shared controls

Browser plugins import [`BrowserPrimitives` from `mini-harness/ui-primitives`](src/browser/api.ts) and inject `miniPrimitives`. The service creates buttons, labelled fields, dialogs, status messages, menus and icons. For example, inside a plugin's `apply(ctx)`:

```ts
const input = document.createElement('input');
const field = ctx.miniPrimitives.field('Label', input);
const save = ctx.miniPrimitives.button('Save', 'primary');
field.append(save);
```

Mount the returned nodes through a page, dialog or slot contribution and attach listeners with that view's signal. Creating a primitive does not register or persist it. The [browser panel example](../../../docs/examples/browser-panel/web.ts) demonstrates controls together with Layout, Settings and message actions.

`icon` accepts a symbolic icon name or a custom SVG path specification. The [API source](src/browser/api.ts) defines the supported control variants; the [icon implementation](src/browser/icons.ts) owns the icon vocabulary.

`diffBlock(parts)` renders preformatted text with optional added, removed or muted tones. Each part can span several lines. Callers supply the text, markers and any output limits.

## Optional layout and styling

Use `ui-row` with optional `ui-wrap`, `ui-stack`, `ui-fill`, `ui-fixed`, `ui-truncate`, `ui-scroll` and `ui-content-width` on any native elements. Row and stack spacing is configurable with `--gap`; list rows also accept `--row-size`. `ui-meta`, `ui-status-dot` (with semantic `data-tone`), `ui-disclosure` and `ui-popover` provide shared presentation without prescribing content or business state. Custom components and unlayered plugin styles remain supported.

Use a standard, `compact` or `wide` field layout. Rows can wrap when the enclosing inline-size container becomes narrow. `ui-option` styles native listbox options, and `ui-nav-action` works with a compactable `ui-nav-label` inside a navigation container.

Use `code-block` on a `pre` or a container of preformatted content to share the theme-aware code surface, border, spacing and monospace typography. The owner decides headers, wrapping, scrolling limits and interactions. Standard text inputs and textareas indicate focus by changing the existing border color, without an extra outline. Composite text editors apply that indication to their outer surface and suppress only the editor's own outline. Non-text controls retain their keyboard focus indicator.

Use `overflowActions(host, label, signal)` for a constrained row with a native overflow popover. Pass the ordered elements to the returned placement function. An owner with fixed sibling controls can supply a bounding element and the available width. The same elements move between the row and the menu as room changes. The primitive measures each contribution in its own max-content box, with the same viewport cap and inherited typography in both locations. Controls can size their own content inside that box.

The built-in composer uses the same choice picker for sending mode and thinking level. The picker combines a quiet button, a popover and listbox options with a selected indicator and keyboard navigation.

Use `bindPopover(trigger, panel, signal, options)` for native popovers. The returned function opens the panel with the trigger as its source. The binding tracks the trigger's position and the panel's size while open and reflects native visibility in `aria-expanded`.

## Disclosure stack

Use `disclosurePanel(title, body)` from `mini-harness/ui-primitives/disclosure-stack` for a panel in an ordered stack. Pass the contributed panels to `DisclosureStack.place` in display order. It manages which panel is expanded as contributions appear or leave. The Conversation view connects the stack to the `conversation.composer-panels` slot. `revealDisclosure` expands and focuses a panel from another control.

## Markdown and lifecycle

The internal [`renderMarkdown`](src/browser/markdown.ts) helper parses with the pinned Marked distribution and sanitizes the result with DOMPurify. It allows a defined subset of elements and attributes, removes arbitrary classes, gives external links safe new-window attributes, and wraps tables for horizontal scrolling. Links use a theme color, and callers can supply decorative icons for destinations they recognize. Task lists display disabled checkboxes that preserve the checked state from the Markdown source. Code blocks include copy controls. These helpers are internal to native views.

The internal `createStreamingMarkdown` helper renders appended GFM text with the same sanitizer and DOM controls. It retains the last two content blocks for reparsing and freezes earlier blocks when their source boundaries are verified. During streaming, raw HTML tokens appear as literal text so they can freeze with the surrounding blocks. Use `reset()` when the stream changes or ends, then use `renderMarkdown()` with the full source for sanitized HTML, reference links and math.

Inline LaTeX uses `$...$` or `\(...\)`. For display math, use `$$...$$` or `\[...\]` on their own lines. Single-dollar delimiters cannot touch inner whitespace or close immediately before a digit, so amounts such as `$5 and $10` stay text. Code spans and fenced code preserve the delimiters as text. KaTeX renders recognized formulas after sanitization with trusted commands disabled and size and expansion limits. Display math scrolls horizontally when it does not fit.

The `core:primitives` browser Entry is enabled by the [web Profile](../../../profiles/web.yml). Its MutationObserver hydrates icons in newly contributed DOM and disconnects on unload. Its stylesheet follows the browser Entry lifetime. It has no configuration or server service, and does not require Settings to render controls.

## Verification

[Rendering tests](../../../test/browser/rendering.spec.ts) exercise Markdown, unsafe input and tool output. [Primitive browser tests](../../../test/browser/ui-primitives.spec.ts) cover overflow, focus and popover positioning. See [UI Theme](../ui-theme/README.md), [UI Layout](../ui-layout/README.md), and the [UI component cookbook](../../../docs/cookbook/adding-a-ui-component.md).
