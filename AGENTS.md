# Agent instructions

English | [中文](AGENTS.zh.md)

mini-harness is one npm distribution composed from Cordis plugins. Private workspace packages mark ownership boundaries, not independent products.

## Before editing

- Read [architecture](docs/architecture.md) and the [package index](docs/packages.md). Check the owning README, subsystem reference, exported contracts, schemas, implementations and tests.
- Read and follow the mandatory [Core Guidelines](docs/core-guidelines/README.md). Cite rule IDs in reviews. Mechanically checkable new rules require gates.
- Follow [engineering conventions](docs/conventions.md), [code style](docs/code-style/README.md), [plugin composition](docs/code-style/plugin-composition.md), [module imports](docs/code-style/module-imports.md), [testing](docs/code-style/testing.md) and [development](docs/development.md).
- Apply the [bilingual documentation rules](docs/AGENTS.md) to every first-party document, including these instructions.

## Changes

- Branch from `main` and open a focused pull request against it. Use native services, effects and YAML Profiles. Keep lower layers domain-neutral and mutable state singly owned. Treat installed and built-in plugins alike.
- Delete superseded paths, tests, contracts and documentation. Keep code and comments in English. Update both languages in the same change for any API, configuration, ownership, lifetime or visible behavior change.
- Review each translation pair before updating its record. Run `pnpm run doc-sync` and `pnpm run check:i18n`, plus targeted behavior checks. Do not add unrelated CI jobs or matrices. Report only tests actually run.
