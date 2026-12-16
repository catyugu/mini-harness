# Build helpers

English | [中文](README.zh.md)

These are build inputs, not plugins to enable in a Profile. Run the relevant toolchain from the package you are building.

- Extend `@catyugu/mini-harness/build/tsconfig.json` for TypeScript defaults.
- Pass the browser entry map to `browserLibrary` from `@catyugu/mini-harness/build` in your Vite configuration. It reads the package’s peer dependencies and leaves those imports external. See [Workbench](../../../examples/workbench/README.md).
- For multiple workspaces, use `@catyugu/mini-harness/build/assembly` to resolve declared exports and rewrite imports in emitted JavaScript and declarations. A missing export fails assembly. Keep the source modules unchanged.

See [Plugin packaging](../../../docs/plugins.md) for the installed layout.
