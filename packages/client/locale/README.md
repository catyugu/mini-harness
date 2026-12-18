# Locale

English | [中文](README.zh.md)

[Settings](../../settings/README.md) publishes the active language preference through `services/harnessLocale`. General writes its own Entry in Harness Home's `cordis.patch.yml`; the ID need not be `locale`. Without a preference, the browser selects the first supported language in its list, then English. A Host without an explicit preference cannot infer a browser's language.

## Adding text

Register both dictionaries beside the feature and augment `LocaleNamespaceMap`. Check translated dictionaries with `LocaleDictOf` from `@catyugu/mini-harness/client-locale/client`. Slot consumers use `Translate`, `TranslateNS`, or `PropsLocale` from `ui-slots`. The renderer supplies `t` for namespaced messages and `text` for deferred `LocalizedText` metadata. Share only genuinely common messages. Keep interpolation names identical in both languages.

Do not cache translated labels in shared state. Language changes update mounted dialogs, menus and settings without discarding drafts. Runtime fallback to the common dictionary or a key is not a translation. Run `pnpm run check:i18n` for the repository gate. See [Task Notes](../../../examples/task-notes/README.md) for a bilingual plugin.

The Host root provides `harnessLocale`. Use `@catyugu/mini-harness/client-locale/shared` for `LocaleConfigSchema`; neither the schema nor browser service types start a plugin.
