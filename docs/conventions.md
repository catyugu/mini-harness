# Engineering conventions

English | [中文](conventions.zh.md)

These constraints guide new work. They are not a claim that every existing file already conforms. Follow the [native composition contracts](code-style/plugin-composition.md).

- Compose native Cordis plugins with YAML Profiles. A scheduler runs work; it should not interpret conversation or tool semantics.
- Keep state with one owner. Add abstractions, capability checks or restrictions only for a demonstrated requirement. Preserve the [security boundary](../SECURITY.md).
- Prefer direct composition and subtraction. Remove obsolete interfaces, implementations, tests and documentation in the same change. Do not keep compatibility layers for internal callers.
- Separate theme, controls, layout, shared view data and feature contributions. Verify the assembled responsive interface.
- Publish one npm package. Private workspaces express ownership; ordinary package exports serve built-in and external consumers alike.
- Test observable results, failure and cancellation. Follow the [documentation rules](AGENTS.md) and [development workflow](development.md).
