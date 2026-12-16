# Contributing

English | [中文](CONTRIBUTING.zh.md)

Start with [architecture](docs/architecture.md), the [package index](docs/packages.md) and [engineering conventions](docs/conventions.md). For an independently installed extension, start with [Create a plugin](docs/cookbook/creating-a-plugin.md).

1. Branch from `main`. Find the owner and test the behavior rather than private implementation details. Review [security](SECURITY.md) for changes to data, execution or plugin trust.
2. Update each affected guide and package README in English and Simplified Chinese in this PR. Either language may lead. Follow the [documentation rules](docs/AGENTS.md); a digest is not a translation review.
3. Follow [development](docs/development.md) for build and verification. Explain visible behavior, ownership changes, commands run and remaining limits. Review existing CI before merging.

## Review a pair

```sh
pnpm run doc-sync --list
pnpm run doc-sync docs/cookbook/adding-a-tool.md
# Only after reviewing both texts and resolving structural errors:
pnpm run doc-sync --write docs/cookbook/adding-a-tool.md
pnpm run doc-sync
pnpm run check:i18n
```

Check the actual command, identifiers, side effects and example in both texts before the write step. Run the full read-only gates again. A runtime dictionary is separate from Markdown: keep its keys and placeholders aligned.
