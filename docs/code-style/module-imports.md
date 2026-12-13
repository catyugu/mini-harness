# Module imports

Workspace package names come from package manifests and remain independent of directory depth. Use imports to express module dependencies, YAML Profiles to compose plugins, and Cordis Fibers to bind runtime lifetimes.

| Context                       | Import                                                              |
| ----------------------------- | ------------------------------------------------------------------- |
| Within the same workspace     | Relative path, such as `./state.ts`                                 |
| Between workspace packages    | Declared export, such as `@mini-harness/prompt`                     |
| External plugins and examples | Installed root export, such as `@catyugu/mini-harness/conversation` |
| Cordis                        | `@catyugu/mini-harness/cordis`                                      |
| Node built-ins                | `node:` prefix, such as `node:fs`                                   |

Use explicit `.ts` extensions for TypeScript source references and `import type` with named types referenced in the importing module. Actual JavaScript assets use their actual extension. The existing build rewrites source imports for distribution; do not introduce aliases, alternative resolvers, or new barrels just to shorten paths.

- Do not use a workspace's own package name to refer to its files. Do not traverse into another workspace's source or tests by relative path.
- Declare each production workspace dependency in the consuming package manifest. Declare shipped plugin modules as ordinary exports in the owning package. Distribution preserves the workspace package name and subpath.
- Unit tests follow the same boundaries, including when using shared fixtures from `test/support/`. Prefer the service contract over another package's concrete implementation. See [Tests](testing.md).
- Profile `name` resolves a standard Node plugin module. The Web App resolves browser module specifiers contributed by the owning activation or selected by ordinary frontend registration. The installed manifest retains each workspace package name and public subpath beneath `@catyugu/mini-harness`. Profile bundles are ordinary resource exports. See [Distribution](../development.md#distribution).
- Resolve file-system paths with `node:path` and module-relative URLs with `import.meta.url`. Do not mix file paths, browser URLs, and module specifiers.

The workspace package is the default encapsulation boundary. Use `src/index.ts` as the canonical package root, including Client packages and shared-only contracts. Keep real environment and resource boundaries explicit. Ordinary subpaths require an actual independent contract or environment boundary.

Every authored package index is public-only. Environment partitions do not justify nested indexes. Use genuine public declarations, explicit named re-exports of the owning implementation, Cordis public augmentations and direct Loader composition. Private module declarations, private or protected members and implementation-specific logic belong in cohesive, semantically named implementation modules. Do not expose private declarations merely for implementation or test convenience. No wildcard barrels, new facades or static activation of another plugin. Keep related private implementation together rather than creating files by code category. This is stricter than DSH's public runtime export convention.

Plugin entry modules export what the Loader consumes; domain contracts have deliberate public exports. Do not statically import another Feature's plugin entry to bypass activation. Keep implementation-only helpers and test conveniences private.

Remove obsolete exports and dependency entries together with their last consumers. Do not retain compatibility aliases for internal refactoring.

Shared endpoint and Config schemas must remain browser-safe. A Client may import the contract module of its Host Feature, but never its server implementation. A Library may import neutral contracts and other libraries, never a Feature implementation. Ordinary public exports are available to built-in and external consumers alike. The browser build verifies the executable dependency graph; physical directory names do not grant publication permission.

共享契约必须可安全加载于浏览器。Client 可以引用 Host 功能的共享 schema，不得导入其服务器实现；Library 只依赖通用契约和其他库，不反向依赖业务功能。普通公开出口对内置与第三方消费者一致。
