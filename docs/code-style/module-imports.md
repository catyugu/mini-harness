# Module imports

English | [中文](module-imports.zh.md)

Imports describe module dependencies, Profiles compose plugins and Fibers bind runtime lifetimes. Workspace names come from manifests, not directory depth.

| Boundary                    | Import                                                     |
| --------------------------- | ---------------------------------------------------------- |
| Same workspace              | Relative source path such as `./state.ts`                  |
| Other workspace             | Declared export such as `@mini-harness/prompt`             |
| Installed plugin or example | Public export such as `@catyugu/mini-harness/conversation` |
| Installed Cordis            | `@catyugu/mini-harness/cordis`                             |
| Node built-in               | `node:` prefix, for example `node:fs`                      |

## Source and publication

Use explicit `.ts` references for repository TypeScript sources and named `import type` for types actually used. No empty type imports. Use the real extension for JavaScript. [Assembly](../development.md) rewrites emitted specifiers. Do not add aliases, alternative resolvers or shortcut barrels. Use `node:path` for filesystem paths and `import.meta.url` for module-relative resources.

Declare each production workspace dependency in the consuming manifest. Do not self-import by package name or traverse into another package's sources or tests. [Tests](testing.md) follow the same rule. Delete obsolete exports and dependency entries with the last consumer.

## Public entry points

Use `src/index.ts` for each package root, including browser-only and shared contracts. Indexes contain public declarations, explicit named re-exports, public Cordis augmentations or direct Loader composition. Keep private declarations, implementation-specific logic and private or protected class members in cohesive named modules. No nested indexes for environment partitions, wildcard exports, compatibility aliases or test-only public APIs.

A public subpath needs an independent contract or runtime boundary. Never statically import another plugin's activation to bypass the Loader. Shared endpoint and configuration schemas must be browser-safe. Browser code may import a Host feature's shared contract, never its implementation. Libraries depend on neutral contracts and libraries, not features. The executable browser graph, not a folder name, determines what is published.
