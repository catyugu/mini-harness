# Development

English | [中文](development.zh.md)

Use Node.js 22.19 or later and the pnpm version in the root [package manifest](../package.json). Respect the [lockfile](../pnpm-lock.yaml). Set `MINI_HARNESS_HOME` to an empty test directory before running a development instance. Do not reuse a normal Home for format or migration experiments.

```sh
pnpm install --frozen-lockfile
pnpm run build
node dist/bin/mini-harness.js web --no-open
```

## Verification

The first two gates below need no product build. Review bilingual changes per [documentation rules](AGENTS.md). Use [test ownership](code-style/testing.md) to select additional checks.

```sh
pnpm run doc-sync
pnpm run check:i18n
pnpm run format:check
pnpm run typecheck
pnpm run build
pnpm run test:node
pnpm exec playwright install chromium --only-shell
pnpm run pack:verify
pnpm run test:examples
pnpm run test:playwright
```

After building, target a compiled file with `node --test dist/packages/tasks/tests/runtime.test.js`. `pnpm test`, `pnpm run check:deps`, `pnpm run test:browser` and `pnpm run pack:check` each include a build. `pnpm run format` formats source; it cannot approve a translation.

## Distribution

TypeScript emits Node ESM and declarations. Assembly projects each workspace export into the single installed package and rewrites imports and module augmentations. For example, `@mini-harness/conversation-stream` becomes `@catyugu/mini-harness/conversation-stream`. Resolution uses the declaring environment as described in [Profiles](profiles.md), not a filesystem search.

One Vite build consumes browser activation exports and browser conditions. Web App publishes the HTML template as a resource and its bootstrap as a browser module. Browser-only exports have no Node target. Independent plugins use their own TypeScript and Vite builds. Multi-workspace distributions can reuse `@catyugu/mini-harness/package-assembly`. See [packaging](plugins.md).

After the final manifest, staging indexes public declarations and paired documentation in `dist/docs/reference/`. Never commit generated navigation. `npm pack ./dist` creates the normal artifact. Verification installs that tarball in a separate consumer and compares navigation with a second installation after moving modules, declarations and browser assets and rewriting only the manifest. The relocated copy also runs Web and Headless with a local model fixture. The examples suite additionally builds, packs, installs, exercises and removes the four [example projects](../examples/README.md); ordinary Node and browser suites do not.

## CI and release

The [CI workflow](../.github/workflows/ci.yml) checks formatting and both language gates before the platform jobs. [Autofix](../.github/workflows/autofix.yml) formats the exact eligible same-repository PR head and never confirms translations. Administrators should require `format` on `main`. A fine-grained `FORMAT_AUTOFIX_TOKEN` allows writeback; forks and main pushes remain check-only. Concurrent pushes must not be overwritten.

Only the owner tags a merged version after successful main CI. The [release workflow](../.github/workflows/release.yml) checks version and ancestry, verifies the package, stages it on npm and creates a GitHub Release draft with the tested tarball. Restrict `npm-release` to `v*` tags and prefer a stage-only `NPM_STAGE_TOKEN` without a 2FA bypass. Prereleases use `alpha`, `beta` or `rc`; stable releases use `latest`. Approve npm staging with 2FA, then review and publish the draft once the package is available. Staging alone publishes neither.
