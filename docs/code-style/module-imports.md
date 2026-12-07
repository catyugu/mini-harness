# Module imports

Workspace package names come from package manifests and remain independent of directory depth. Use imports to express module dependencies, YAML Profiles to compose plugins, and Cordis Fibers to bind runtime lifetimes.

| Context                           | Import                                                               |
| --------------------------------- | -------------------------------------------------------------------- |
| Within the same workspace         | Relative path, such as `./state.ts`                                  |
| Between workspace packages        | Declared export, such as `@mini-harness/conversation-execution/api`  |
| External plugins and SDK examples | Installed root export, such as `mini-harness/conversation-execution` |
| Cordis                            | `mini-harness/cordis`                                                |
| Node built-ins                    | `node:` prefix, such as `node:fs`                                    |

Use explicit `.ts` extensions for TypeScript source references and `import type` with named types referenced in the importing module. Actual JavaScript assets use their actual extension. The existing build rewrites source imports for distribution; do not introduce aliases, alternative resolvers, or new barrels just to shorten paths.

- Do not use a workspace's own package name to refer to its files. Do not traverse into another workspace's source or tests by relative path.
- Declare each production workspace dependency in the consuming package manifest. Declare shipped plugin modules with `./plugin/<id>` exports in the owning package. The build collects them for the installed manifest.
- Unit tests follow the same boundaries, including when using shared fixtures from `test/support/`. Prefer the service contract over another package's concrete implementation. See [Tests](testing.md).
- Profile `module` and `browser` fields resolve standard module specifiers. The installed manifest exports shipped entries under `mini-harness/plugins/` and Profile bundles under `mini-harness/profiles/`. See [Distribution](../development.md#distribution).
- Resolve file-system paths with `node:path` and module-relative URLs with `import.meta.url`. Do not mix file paths, browser URLs, and module specifiers.

Remove obsolete exports and dependency entries together with their last consumers. Do not retain compatibility aliases for internal refactoring.
