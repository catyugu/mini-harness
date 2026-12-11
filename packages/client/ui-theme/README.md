# UI Theme

Owns the application's visual tokens and selected color scheme. Controls and feature styles consume those tokens; Theme does not own their layout or behavior.

## Configuration and activation

The [Web bundle](../../../profiles/web.patch.yml) enables `mini-harness/plugins/ui-theme` as the live Entry `theme`. The [configuration schema](src/manifest.ts) accepts `system`, `light`, and `dark` for `appearance` and defaults to `system`. Add an override to the Profile's `cordis.patch.yml` to select a scheme.

```yaml
- id: theme
  config:
    appearance: dark
```

See [Profiles](../../../docs/profiles.md) for editing an existing Entry and layer precedence.

## Browser behavior and ownership

The host plugin supplies the initial color scheme to the Web listener. [`setup.tsx`](src/browser/setup.tsx) applies `data-theme` to the document root and subscribes to accepted updates. The [stylesheet](src/browser/style.css) defines the tokens and system-color-scheme behavior. There is no separate theme service or public SDK module. Tokens include semantic colors, typography, spacing, control and icon sizes, shadows and motion. Native CSS layers are ordered by the startup stylesheet; unlayered custom styles can override these defaults.

When `miniSettings` is available, Theme registers a bound selector in `settings.general.group.display.item` and reads the same typed Entry mirror. Theme activation and changes also work without Settings. Unloading Theme releases the subscription, removes the document attribute and removes its Entry-owned stylesheet; the optional Settings contribution follows its injected lifetime.

## Design foundation

`style.css` defines a static color palette and semantic tokens mapped directly to that palette. `foundation.css` defines the native reset and shared layout utilities. Theme-dependent colors use `light-dark()` with the active `color-scheme`. Components consume semantic colors; do not add intermediate forwarding aliases or compatibility names. Keep local geometry and one-off decorative colors beside their owner.

## Typography

Use `--font-body` and `--line-body` for readable prose, `--font-ui` and `--line-ui` for controls and navigation, `--font-meta` for secondary information, `--font-caption` for timestamps and compact annotations, and `--font-code` with `--font-mono` for code. The default title scale is `--font-title`, `--font-heading`, and `--font-section`. These are shared defaults; contributed views may override them locally. Text sizing is independent of control and icon sizing. Locale owns `html.lang`; the theme uses `:lang(zh)` to prefer installed Chinese UI fonts (`Microsoft YaHei UI`, `PingFang SC`, `Noto Sans CJK SC`, `Microsoft YaHei`) and a 1.5 control line height. Labels use normal weight, headings use their explicit hierarchy, and code retains the monospace stack. No downloaded font or second language state is introduced. The existing settings browser scenario records computed typography and the actual rendered platform font through Chromium's font diagnostics, including Windows CI.

## Verification

[Settings tests](../../../test/browser/settings.spec.ts) cover live theme changes, persistence and reachable controls across viewport sizes. [File-view tests](../../../test/browser/files.spec.ts) exercise themed responsive panels. See [UI Components](../ui-components/README.md) for shared controls and [Settings](../../settings/README.md) for the contribution contract.
