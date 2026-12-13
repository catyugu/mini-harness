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

| Command                 | Purpose                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| `pnpm run format`       | Apply repository formatting                                          |
| `pnpm run format:check` | Check formatting                                                     |
| `pnpm run typecheck`    | Strict compile-only check                                            |
| `pnpm test`             | Build and execute Node tests                                         |
| `pnpm run check:deps`   | Build and check package boundaries                                   |
| `pnpm run test:browser` | Build and run Playwright tests                                       |
| `pnpm run pack:check`   | Build and verify the published tarball and external plugin consumers |
| `pnpm run check`        | Formatting check, build and Node tests                               |

Choose the suite according to [test ownership](code-style/testing.md) and follow [module import boundaries](code-style/module-imports.md). After building, run a focused test with `node --test dist/packages/tasks/tests/runtime.test.js` (substitute the relevant compiled test file). The Node test runner also covers [framework](../test/framework/), [plugin integration](../test/plugins/) and [system](../test/system/) suites. The runner executes four test files concurrently, and the [browser suites](../test/browser/) run four Playwright workers; each browser test still launches an isolated application and provider. For browser tests, first run `pnpm exec playwright install chromium --only-shell`; the browser suites cover desktop, tablet, and mobile workflows.

## Distribution

The build discovers manifests from the pnpm workspace patterns and stages the publishable package in `dist/`. Workspace manifests declare ordinary public exports. The staged manifest maps the workspace package name and each public subpath directly to `@catyugu/mini-harness/<name>[/<subpath>]`. Plugin entries currently use `./plugin/<id>` and are published at `@catyugu/mini-harness/plugins/<id>`. Each plugin package exports its flat `locale/` resources under `./locale/`. The staged manifest exposes those resources under `@catyugu/mini-harness/plugins/<id>/locale/` for each declared plugin entry. Related entries share the same files, with metadata keyed by published plugin specifier; distinct business plugins use nested workspace packages, not nested locale directories. The examples compile against that same manifest. Profiles, browser assets, TypeScript declarations, documentation and notices ship alongside the compiled code. Every published TypeScript entry points to its ordinary emitted declaration, including plugin entries. Declaration emission does not require a separate visibility or pruning pass. The browser build links source entries in one esbuild graph and writes ESM, shared chunks, CSS and assets in the staged Web Server's bundle resource directory. Declare an independently importable browser module with the standard `browser` condition on its ordinary workspace export. The build derives the public import map and boot resource from actual output, and emits the same small JSON resource declaration for each contribution as independent plugin builds use. The Web build also copies package-owned `public/` resources into its public root. The runtime locates its own resources relative to its module, not the distribution root. Host resolves the installed package manifest through its ordinary `./package.json` resource export. Use this convention for resources selected by name, such as file icons. Packages own their relative public paths.

Run `npm pack ./dist` to create a local tarball. Package verification installs the tarball in a clean npm project and exercises external plugins, the Headless CLI and the Web application against a local mock model.

### Release

The [release workflow](../.github/workflows/release.yml) runs only on version tags. It verifies the root package version, main ancestry and successful CI, builds the package, verifies installation and stages the tested tarball on npm. Prereleases use the corresponding `alpha`, `beta` or `rc` dist-tag; stable versions use `latest`.

The repository owner configures the `npm-release` GitHub environment to allow only `v*` tags and stores an npm granular access token with staging access as its `NPM_STAGE_TOKEN` secret. Use the same credential for the first and later releases, rotating it before expiration. A stage-only token without bypass 2FA is recommended. No trusted publisher or OIDC configuration is required.

After the version change is merged and main CI succeeds, the repository owner creates and pushes the matching tag (for example, `v0.1.0-alpha.1`). Review and approve the staged version on npmjs.com with 2FA. The workflow never directly publishes or approves a release. A token that also permits direct publishing is not itself a stage-only security boundary.

## CI

The [CI workflow](../.github/workflows/ci.yml) runs `format:check` in its `format` job before the Node, browser and installed-plugin jobs. A formatting failure blocks those jobs. The independent [Autofix workflow](../.github/workflows/autofix.yml) runs alongside CI on same-repository pull requests (except Dependabot). It formats the exact PR head, verifies the result, and pushes a formatting-only commit to the PR branch only when tracked files change. A clean tree produces no commit, so the subsequent PR event does not cause a push loop. Fork PRs and pushes to `main` are check-only. A concurrent push is not overwritten.

For repository administrators: require the `format` status check in the `main` branch rules to enforce this gate at merge time. Configure the Actions secret `FORMAT_AUTOFIX_TOKEN` with a fine-grained personal access token with Contents write access (and Workflows write access if formatting changes workflow files). This allows the autofix push to trigger CI automatically on the new PR head. A missing or invalid token fails writeback rather than falling back to the built-in token.
