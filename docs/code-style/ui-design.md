# UI design

- Theme owns the static color palette, semantic colors, typography, spacing, radius, elevation, focus and motion. Map semantic colors directly to the palette; components consume semantic roles. Do not add intermediate forwarding aliases or global tokens for feature-local constants. Use the same roles in both themes. Delete superseded names and migrate callers instead of retaining compatibility aliases.
- Use the shared React component or native element before creating a control. Keep its DOM structure, component-owned CSS Modules, keyboard behavior and responsive variants together; use native attributes and a small set of meaningful variants. Never put feature state, service names or feature-specific layout in the shared component.
- Use native Flexbox and Grid, or the small existing layout utilities. Do not create a second layout or component framework. The feature owns content layout and the application frame owns the space it allocates.
- Pair font size with line height. Use common control heights, alignment and radius by role. An icon and its label form one visual unit. Use consistent gaps within a group and larger gaps between groups.
- Use a surface's own border, radius and shadow rather than overriding individual descendants. Keep focus visible, make controls reachable without hover, and allow content to wrap or scroll at narrow widths. Do not style unrelated feature elements from a local stylesheet.
- Keep data and decisions with their existing owner. Components receive values and callbacks or native event handlers; slots own mounting. Do not introduce parallel shared state for UI.
- Review the assembled interface, not just the isolated controls: compare alignment, density, hierarchy, repeated controls, overflow, dark/light theme and touch interaction in context. Component conformance alone cannot establish visual quality.

See [Theme](../../packages/client/ui-theme/README.md), [Components](../../packages/client/ui-primitives/README.md) and [frontend composition](../subsystems/frontend.md).
