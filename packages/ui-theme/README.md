# UI Theme

English | [中文](README.zh.md)

The Web bundle enables `@catyugu/mini-harness/ui-theme/host` as `theme`. Choose `system` (default), `light` or `dark` under General, or override the Entry in the [Profile](../../docs/profiles.md) file `cordis.patch.yml`:

```yaml
- id: theme
  config:
    appearance: dark
```

The Host supplies the initial scheme. The browser follows accepted changes through the Entry mirror and sets `data-theme` on the document root. The `settings.general.item` contribution is optional. Removing Theme releases the subscription, attribute and stylesheet; removing Settings alone does not disable Theme.

## Styling a view

Use the semantic tokens from `style.css` rather than copying a palette or adding aliases. `foundation.css` supplies native reset and scrollbar defaults. Keep layout and local decoration in feature CSS Modules. Unlayered rules override the shared layers. See [UI Primitives](../client/ui-primitives/README.md).

Use `--font-body` for prose, `--font-ui` for controls, `--font-meta` and `--font-caption` for secondary information, and `--font-code` with `--font-mono` for code. Verify the installed Chinese font fallback and forced colors in the target browser. Text, icon and control sizes are independent.
