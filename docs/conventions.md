# Engineering conventions

These are design constraints for new changes, not claims that every existing implementation is ideal.
[Plugin composition contracts](code-style/plugin-composition.md) define the mandatory architecture rules for all plugins.

- The application is a composition of native Cordis plugins and YAML Profiles.
- Lower-level mechanisms do not interpret higher-level business concepts. For example, a task runtime schedules async functions, not conversations or tool calls.
- Do not create abstractions, capability checks, or defensive restrictions without a real requirement. Preserve the trust and resource policies in [SECURITY.md](../SECURITY.md).
- Prefer subtraction and direct composition. Refactoring removes old interfaces, dead implementations, obsolete tests, and stale documents. Do not introduce compatibility layers solely to preserve internal callers.
- Separate UI theme, controls, layout, shared view state, and feature contributions. Preserve the common visual language and responsive behavior.
- Publish one npm package; private workspace packages express source ownership. Use ordinary package exports for plugin contracts.
- Document and test observable contracts, including non-obvious failure and cancellation behavior. See [documentation rules](AGENTS.md) and [development](development.md).
