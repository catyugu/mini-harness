# Development

## Working loop

Use Node.js 22.19 or later and the pnpm version recorded in the root `packageManager` field. Install that version directly or use Corepack when available (`corepack pnpm` selects the declared version). Dependencies and versions are declared in [package.json](../package.json) and [pnpm-lock.yaml](../pnpm-lock.yaml).

```sh
pnpm install --frozen-lockfile
pnpm run build
node dist/bin/mini-harness.js --no-open
```

Use a separate `MINI_HARNESS_HOME` for experiments that should not touch your normal configuration or conversations. See [Profiles](profiles.md) for custom compositions and config dumps.

## Verification

| Command                 | Purpose                                                           |
| ----------------------- | ----------------------------------------------------------------- |
| `pnpm run format`       | Apply repository formatting                                       |
| `pnpm run format:check` | Check formatting                                                  |
| `pnpm run typecheck`    | Strict compile-only check                                         |
| `pnpm test`             | Build and execute Node tests                                      |
| `pnpm run check:deps`   | Build and check package boundaries                                |
| `pnpm run test:browser` | Build and run Playwright tests                                    |
| `pnpm run pack:check`   | Build and verify the published tarball and external SDK consumers |
| `pnpm run check`        | Formatting check, build and Node tests                            |

Choose the suite according to [test ownership](code-style/testing.md) and follow [module import boundaries](code-style/module-imports.md). After building, run a focused test with `node --test dist/packages/tasks/tests/runtime.test.js` (substitute the relevant compiled test file). The Node test runner also covers [framework](../test/framework/), [plugin integration](../test/plugins/) and [system](../test/system/) suites. For browser tests, first run `pnpm exec playwright install chromium --only-shell`; the [browser suites](../test/browser/) cover desktop, tablet, and mobile workflows.

## Compiler boundaries

The root [TypeScript solution](../tsconfig.json) has no source files. Host and Client are separate composite projects with separate Cordis service and event augmentations. Both reference the shared project, which emits the platform-neutral contracts and Cordis runtime once. The Host uses Node ambient types and no DOM library; the Client uses browser libraries without automatically loading Node types. Host tests, Client unit tests and browser end-to-end drivers have separate test projects, so test tooling and DOM types do not enter the production Host compilation, and Node test tooling does not enter the Client production compilation.

`pnpm run typecheck` builds this project graph; `pnpm run build` cleans it first, resolves workspace imports, stages assets and creates the single installed npm package. No aggregate Host/Client program is permitted. No additional CI job is needed.

## Distribution

The build discovers manifests from the pnpm workspace patterns and stages the publishable package in `dist/`. Workspace manifests declare plugins under `./plugin/<id>` and SDK entry points under `./sdk/<name>`. The staged manifest exposes them as `mini-harness/plugins/<id>` and `mini-harness/<name>`. Each plugin package exports its flat `locale/` resources under `./locale/`. The staged manifest exposes those resources under `mini-harness/plugins/<id>/locale/` for each declared plugin entry. Related entries share the same files, with metadata keyed by published plugin specifier; distinct business plugins use nested workspace packages, not nested locale directories. The examples compile against that same manifest. Profiles, browser assets, SDK declarations, documentation and notices ship alongside the compiled code.

Run `npm pack ./dist` to create the tarball. Release publishing uses `npm publish ./dist`. Package verification installs the tarball in a clean npm project and exercises external plugins, the Headless CLI and the Web application against a local mock model.

## CI

The [CI workflow](../.github/workflows/ci.yml) runs `format:check` in its `format` job before the Node, browser and installed-plugin jobs. A formatting failure blocks those jobs. The independent [Autofix workflow](../.github/workflows/autofix.yml) runs alongside CI on same-repository pull requests (except Dependabot). It formats the exact PR head, verifies the result, and pushes a formatting-only commit to the PR branch only when tracked files change. A clean tree produces no commit, so the subsequent PR event does not cause a push loop. Fork PRs and pushes to `main` are check-only. A concurrent push is not overwritten.

For repository administrators: require the `format` status check in the `main` branch rules to enforce this gate at merge time. Configure the Actions secret `FORMAT_AUTOFIX_TOKEN` with a fine-grained personal access token with Contents write access (and Workflows write access if formatting changes workflow files). This allows the autofix push to trigger CI automatically on the new PR head. A missing or invalid token fails writeback rather than falling back to the built-in token.
