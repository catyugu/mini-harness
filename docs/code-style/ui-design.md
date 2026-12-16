# UI design

English | [中文](ui-design.zh.md)

Inspect both the component and its consumer at the [pinned DSH revision](https://github.com/deepseek-ai/deepseek-harness/tree/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client) before changing composition. Compare structure, ownership, mounting and interaction, not just names or screenshots. Document the source mapping in the owner's README. The compact mini-harness brand and curated Catppuccin file icons are artwork exceptions, not new control conventions.

Do not add or keep wrappers, adapters, registries or caches without a concrete counterpart. Remove obstacles to direct composition and migrate every consumer. Delete obsolete tests, docs and compatibility names.

## Visual ownership

- [Theme](../../packages/ui-theme/README.md) maps semantic roles directly to its palette. Share typography, spacing, radius, elevation, focus and motion. Use the same roles in both themes. Keep local constants local.
- Prefer [Primitives](../../packages/client/ui-primitives/README.md) or native controls. Keep DOM, CSS Modules, keyboard behavior and responsive variants together. Controls own internal layout; the frame allocates space. Use native flex and grid rather than global utility classes.
- Pair font size with line height. Align control heights and radii by role. Group an icon and its label visually, with larger gaps between groups. Style the surface, not private descendants.
- Guard hover treatments with `@media (hover: hover)`. Preserve visible keyboard focus and touch access. Wrap or scroll actions without moving mounted controls to another tree. Scope third-party classes such as CodeMirror with `:global()` inside the owner.

Keep data and decisions with the feature. Controlled fields display the registration model's draft, version, commands and feedback. Review the [assembled interface](../subsystems/frontend.md) for hierarchy, density, alignment, overflow, light and dark contrast, keyboard operation and touch interaction.
