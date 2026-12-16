# Development

## Working loop

Use Node.js 22.19 or later and the pnpm version recorded in the root `packageManager` field. Install that version directly or use Corepack when available (`corepack pnpm` selects the declared version). Dependencies and versions are declared in [package.json](../package.json) and [pnpm-lock.yaml](../pnpm-lock.yaml).

```sh
pnpm install --frozen-lockfile
pnpm run build
node dist/bin/mini-harness.js web --no-open
```

Use a separate `MINI_HARNESS_HOME` for experiments that should not touch your normal configuration or conversations. See [Profiles](profiles.md) for custom compositions and config dumps.

## Verification

| Command                  | Purpose                                                        |
| ------------------------ | -------------------------------------------------------------- |
| `pnpm run format`        | Apply repository formatting                                    |
| `pnpm run format:check`  | Check formatting                                               |
| `pnpm run typecheck`     | Strict compile-only check                                      |
| `pnpm test`              | Build and execute Node tests                                   |
| `pnpm run check:deps`    | Build and check package boundaries                             |
| `pnpm run test:browser`  | Build and run Playwright tests                                 |
| `pnpm run pack:check`    | Build and verify the package tarball and installed application |
| `pnpm run test:examples` | Verify examples as local plugins against an installed tarball  |
| `pnpm run check`         | Formatting check, build and Node tests                         |

Choose the suite according to [test ownership](code-style/testing.md) and follow [module import boundaries](code-style/module-imports.md). After building, run a focused test with `node --test dist/packages/tasks/tests/runtime.test.js` (substitute the relevant compiled test file). The Node test runner also covers [framework](../test/framework/), [plugin integration](../test/plugins/) and [system](../test/system/) suites. The runner executes four test files concurrently, and the [browser suites](../test/browser/) run four Playwright workers; each browser test still launches an isolated application and provider. For browser tests, first run `pnpm exec playwright install chromium --only-shell`; the browser suites cover desktop, tablet, and mobile workflows.

## Distribution

TypeScript checks the workspace and emits Node ESM and declarations using the shared build configuration. Release assembly maps each package's declared exports to the installed name and the same subpath. For example, `@mini-harness/conversation/stream` becomes `@catyugu/mini-harness/conversation/stream`. Assembly rewrites module specifiers and augmentation names in emitted JavaScript and declarations. Runtime imports use npm package resolution. The Loader's `resolveModule` uses one synchronous, scoped Node `registerHooks` resolution hook to supply the declaring file as `parentURL` to native ESM resolution; the hook is deregistered in `finally`. On Node 22/24, the second argument of `import.meta.resolve` requires an experimental flag, so it is not a portable replacement. Bundle-owned modules resolve in the declaring bundle's environment; user-selected bare modules resolve in the Profile's environment. Relative paths resolve from their declaring file. This preserves ordinary `import` conditions and the declaring package's installed dependencies without a custom resolver.

One Vite build compiles each workspace’s `./frontend/browser` activation namespace (including its subpaths) and ordinary exports declaring a `browser` condition into `dist/browser/`. Activation exports publish browser bundles and declarations, not Node runtime targets; other browser exports enter the public import map. The Profile or an active Host companion selects which modules to activate, and their styles follow that activation. Ordinary Node/default exports retain the emitted Node modules. The browser build shares React/Cordis identity and applies the shared chunk and WOFF2 optimizations. File icons and other feature assets use ordinary Vite imports. The Web App exports its HTML and static resources through the ordinary resource-copy path and its bootstrap through the ordinary browser build. It resolves the bootstrap and shared browser modules from installed exports, publishes their validated Vite assets, and serves the static HTML template with the resolved bootstrap URL, import map and shared styles. The finished application ships as one npm package.

A plugin that publishes on its own can use TypeScript and Vite directly. Multi-package authors who stage one npm distribution can import `workspacePackages`, `installedAddress`, and `resolveImports` from `@catyugu/mini-harness/build/assembly`. Use the declared workspace exports to form the distribution manifest and call `resolveImports(output, packageName, workspace)` on the emitted tree before packing. See the [authoring examples](plugins.md#browser-entries).

Run `npm pack ./dist` to create a local tarball. Package verification checks the ordinary tarball inventory and measures its size. It relocates emitted Node modules, declarations, and browser resources without changing public export keys, packs that copy, and installs it in a clean npm project. The checks exercise the installed Headless CLI and Web application against a local mock model. The ordinary (not relocated) tarball remains the release artifact.

After `pnpm run build` and `pnpm exec playwright install chromium --only-shell`, use `pnpm run test:examples` to build, install, run, disable and remove the four examples as local Profile plugins. This suite reuses the package verification and runs against the same installed tarball in one pass. It is separate from the Node and Playwright suites.

### Release

The [release workflow](../.github/workflows/release.yml) runs only on version tags. It verifies the root package version, main ancestry and successful CI, builds the package, verifies installation and stages the tested tarball on npm. Prereleases use the corresponding `alpha`, `beta` or `rc` dist-tag; stable versions use `latest`.

The repository owner configures the `npm-release` GitHub environment to allow only `v*` tags and stores an npm granular access token with staging access as its `NPM_STAGE_TOKEN` secret. Use the same credential for the first and later releases, rotating it before expiration. A stage-only token without bypass 2FA is recommended. No trusted publisher or OIDC configuration is required.

After the version change is merged and main CI succeeds, the repository owner creates and pushes the matching tag (for example, `v0.1.1-alpha.1`). Once npm staging succeeds, the workflow creates a GitHub Release draft with GitHub-generated release notes and the same verified tarball as an asset. Alpha, beta and RC versions are marked as prereleases; stable releases use GitHub's default latest-release selection.

Review and approve the staged version on npmjs.com with 2FA. Edit the GitHub Release draft if needed, then publish it after the npm version is available. The workflow neither publishes the npm package nor publishes the GitHub draft. A token that also permits direct publishing is not itself a stage-only security boundary.

## CI

The [CI workflow](../.github/workflows/ci.yml) runs `format:check` in its `format` job before the Node, browser and examples jobs. A formatting failure blocks those jobs. The independent [Autofix workflow](../.github/workflows/autofix.yml) runs alongside CI on same-repository pull requests (except Dependabot). It formats the exact PR head, verifies the result, and pushes a formatting-only commit to the PR branch only when tracked files change. A clean tree produces no commit, so the subsequent PR event does not cause a push loop. Fork PRs and pushes to `main` are check-only. A concurrent push is not overwritten.

For repository administrators: require the `format` status check in the `main` branch rules to enforce this gate at merge time. Configure the Actions secret `FORMAT_AUTOFIX_TOKEN` with a fine-grained personal access token with Contents write access (and Workflows write access if formatting changes workflow files). This allows the autofix push to trigger CI automatically on the new PR head. A missing or invalid token fails writeback rather than falling back to the built-in token.
