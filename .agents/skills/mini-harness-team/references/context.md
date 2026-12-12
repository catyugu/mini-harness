# Team context

Read this page, your role card in [roles](roles.md), and the task card before acting. Do not start with a repository-wide read. Follow the links below only for the question at hand.

## System in one page

- mini-harness is one npm package composed from Cordis plugins and YAML Profiles.
- Host and browser are separate runtimes connected by shared contracts over Transport.
- Host packages own business state, configuration and API contracts. Client packages own browser interaction state, views and contributions. Host must not import Client.
- UI Runtime is the browser-side Cordis graph. UI Slots compose views. Transport carries projections and commands.
- Tests belong to their owning layer: Node system, framework and plugin tests, and Playwright browser tests.

Read [architecture](../../../../docs/architecture.md) for boundaries, [package index](../../../../docs/packages.md) for ownership, and [frontend subsystem](../../../../docs/subsystems/frontend.md) for the client graph.

## Where to look

| Need                               | Start with                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| Boundaries, dependency direction   | [Architecture](../../../../docs/architecture.md)                                             |
| Package owner and README           | [Package index](../../../../docs/packages.md)                                                |
| Plugin lifecycle and composition   | [Plugin composition](../../../../docs/code-style/plugin-composition.md)                      |
| Test layer and ownership           | [Testing](../../../../docs/code-style/testing.md)                                            |
| Build, focused tests, distribution | [Development](../../../../docs/development.md)                                               |
| Repository-wide code rules         | [Core guidelines](../../../../docs/core-guidelines/README.md)                                |
| Profiles and configuration         | [Profiles](../../../../docs/profiles.md), [Configuration](../../../../docs/configuration.md) |
| Host transport and UI bootstrap    | [Transport subsystem](../../../../docs/subsystems/transport.md)                              |

## Commands

Run from the repository root.

| Command                                                             | Purpose                      |
| ------------------------------------------------------------------- | ---------------------------- |
| `pnpm install --frozen-lockfile`                                    | Install the locked workspace |
| `pnpm run build`                                                    | Compile and stage `dist/`    |
| `pnpm run typecheck`                                                | Compile-only check           |
| `pnpm run format:check`                                             | Formatting gate              |
| `node --test dist/test/system/<name>.test.js`                       | One compiled Node test       |
| `pnpm exec playwright test test/browser/<name>.spec.ts --workers=2` | One browser spec             |
| `pnpm run check:deps`                                               | Package boundary check       |
| `pnpm run pack:check`                                               | Published package check      |
| `node .agents/skills/mini-harness-team/scripts/check-team.mjs`      | Team content check           |

## Stable rules and pitfalls

- One authoritative owner per shared state. Put tests at the owning layer; do not add coverage-only tests.
- No backward compatibility, legacy aliases, dual code paths, or migration entry points unless the user explicitly asks.
- Writable work uses `.worktrees/<task>`; read-only roles use the main checkout read-only and do not need a worktree.
- Browser tests use an isolated application instance and a separate port. The settings PATCH helper retries at most once on a connection reset; do not add retries elsewhere.
- The test runners are fixed at four-way parallelism: Node `--test-concurrency=4` and Playwright `workers: 4`. Do not raise it.
- Timestamps that cross the Host and browser boundary need one shared time basis. Do not add a new comparison between a server timestamp and the browser wall clock; the shared basis is under review.
- Approval timeout and denial do not terminate the run. The model sees a result that says the operation was not executed and must not be retried; the server still makes the decision.
- Do not store absolute paths, usernames, host names, ports, tokens, or installed locations in the repository.

## Client UI architecture

Read the authoritative [UI design guideline](../../../../docs/code-style/ui-design.md) before changing client UI. Follow DSH's corresponding component, composition, lifetime and styling design. Remove obsolete wrappers, caches and compatibility APIs with their callers; record a concrete DSH counterpart for each abstraction retained or introduced.

## Open decisions

- Cross-boundary time semantics: choose the shared basis and migrate Approval, RunSummary, Subagents, Background, and Questions.

## Keeping this page current

Add only facts that stay true across tasks. A decision that changes user-visible behavior belongs in the owning README and, when it must guide every contributor, in a dated `notes/` entry. Do not put task status, evidence, or role lessons here.
