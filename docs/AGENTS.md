# Documentation rules

English | [中文](AGENTS.zh.md)

All first-party Markdown is bilingual: root and maintenance documents, guides, package and plugin READMEs, examples and new topics. English and Simplified Chinese have equal status. Start from either and deliver both in one PR. A summary in the other language is not a translation. Do not translate vendored originals, licenses, third-party notices, code or declaration data. Explain generated navigation in both languages; ship mechanical data once.

## Pairing

Keep `foo.md`, `foo.zh.md` and `foo.i18n.yaml` together. Use one H1 followed immediately by the switcher paragraph. In English write `English | [中文](foo.zh.md)`; in Chinese write `[English](foo.md) | 中文`. Keep ordinary local links in the reader's language and target the corresponding heading. Move or delete both texts, their record and incoming links together.

Match heading order and depth, lists, tables, links, inline commands and identifiers. Keep code fences and shared generated regions identical. Translate meaning, not sentence boundaries. Use Entry for 条目, Fiber for 激活实例, scope for 作用域, contract for 契约 and projection for 投影. Keep product identifiers and CLI output literal. Check current UI labels in their dictionaries.

## Review and record

```sh
pnpm run doc-sync --list
pnpm run doc-sync docs/cookbook/adding-a-tool.md
# Only after reviewing both texts and resolving structural errors:
pnpm run doc-sync --write docs/cookbook/adding-a-tool.md
pnpm run doc-sync
pnpm run check:i18n
```

`--list` only reports status. A path checks one pair; without arguments the check covers all discovered pairs. Verify both texts against the actual CLI, exported types, schemas, UI, examples and tests. Compare prerequisites, defaults, side effects, cancellation, errors and removal. Format the pair before using `--write` on that reviewed topic only. Structural errors block writing. CI, builds and formatting never approve translations. Do not bulk-refresh hashes or call a translation service from the build.

The English heading slug path identifies each section. The preamble uses `/` and repeated paths start at `~2`. The record stores the first 16 hexadecimal digits of SHA-256 for each side's normalized Markdown including its heading, under `en` and `zh`. Switchers, code fences and generated blocks are handled separately. No residual block means no record. Digests detect edits, not factual or semantic agreement.

Runtime dictionaries use a separate gate for exported locale metadata, browser keys and interpolation placeholders. Missing translations cannot rely on fallback. See [Locale](../packages/client/locale/README.md).

## One home per fact

- Public signatures and validation belong in exported declarations and schemas. Explain non-obvious lifetime guarantees in the owning JSDoc. Do not maintain a second API table.
- Put ownership, minimal public usage, dependencies, failure and disposal in the package README. Libraries document functions, UI features document contributions and composition packages explain resolution. Avoid fixed boilerplate.
- Put coordination in [subsystem guides](README.md), commands in the user guide and build checks in [development](development.md). Reuse the [installed examples](../examples/README.md). Distinguish runnable projects from illustrative fragments.
- Keep normative rules in [Core Guidelines](core-guidelines/README.md) and [code style](code-style/README.md). Describe implemented behavior separately. Published links must resolve in the installed package, without private source trees.
