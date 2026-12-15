# UI Theme

Owns the application's visual tokens and selected color scheme. Controls and feature styles consume those tokens; Theme does not own their layout or behavior.

## Configuration and activation

The [Web bundle](../../profiles/web.patch.yml) enables `@catyugu/mini-harness/ui-theme/host` as the live Entry `theme`. The [configuration schema](src/host.ts) accepts `system`, `light`, and `dark` for `appearance` and defaults to `system`. Add an override to the Profile's `cordis.patch.yml` to select a scheme.

```yaml
- id: theme
  config:
    appearance: dark
```

See [Profiles](../../../docs/profiles.md) for editing an existing Entry and layer precedence.

## Browser behavior and ownership

The host plugin supplies the initial color scheme to the Web listener. [`appearance.tsx`](src/browser/appearance.tsx) applies `data-theme` to the document root and subscribes to accepted updates. The [stylesheet](src/browser/style.css) defines the tokens and system-color-scheme behavior. There is no separate theme service or public SDK module. Tokens include semantic colors, typography, spacing, control and icon sizes, shadows and motion. Native CSS layers are ordered by the startup stylesheet; unlayered custom styles can override these defaults.

Theme contributes three native Light, Dark, and System buttons in `settings.general.item`, following DSH’s Appearance row, and reads the same typed Entry mirror through its registration-owned settings model. Theme activation and changes also work without Settings. Unloading Theme releases the subscription, removes the document attribute and removes its Entry-owned stylesheet; the optional Settings contribution follows its injected lifetime.

## Design foundation

`style.css` defines a static color palette and semantic tokens mapped directly to that palette. `foundation.css` defines the native reset and shared scrollbar skin, following [DSH](https://github.com/deepseek-ai/deepseek-harness/blob/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-theme/src/styles/scrollbar.css): 5px native scrollbars with transparent tracks and subdued theme colors that strengthen on hover, with a standard thin-scrollbar fallback and native forced-colors behavior. Features own their scroll containers and may override the native defaults. Components and features import their own CSS Modules for layout and surface styles; there is no global feature utility stylesheet. Theme-dependent colors use `light-dark()` with the active `color-scheme`. Components consume semantic colors; do not add intermediate forwarding aliases or compatibility names. Keep local geometry and one-off decorative colors beside their owner.

## Typography

Use `--font-body` and `--line-body` for readable prose, `--font-ui` and `--line-ui` for controls and navigation, `--font-meta` for secondary information, `--font-caption` for timestamps and compact annotations, and `--font-code` with `--font-mono` for code. The default title scale is `--font-title`, `--font-heading`, and `--font-section`. These are shared defaults; contributed views may override them locally. Text sizing is independent of control and icon sizing. Both proportional and monospace stacks include Chinese platform fallbacks; the monospace generic family is last so an installed CJK face can handle Chinese code comments before a system fallback. Check the fonts actually installed in the target browser when reviewing Chinese text.

## Verification

[Settings tests](../../../test/browser/settings.spec.ts) cover live theme changes, persistence and reachable controls across viewport sizes. [File-view tests](../../../test/browser/files.spec.ts) exercise themed responsive panels. See [UI Primitives](../ui-primitives/README.md) for shared controls and [Settings](../../settings/README.md) for the contribution contract.
