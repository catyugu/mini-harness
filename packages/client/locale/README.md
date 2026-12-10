# Locale

Locale is the Client owner of dictionary registration, active language and translation. Its Host face is the `locale` Entry in [Settings](../../settings/README.md); the preference is persisted through the existing Profile Config editor in Harness Home's `cordis.patch.yml`.

The implementation follows DSH's typed namespace and Renderer-injection composition. Each Feature registers English and Chinese dictionaries and augments `LocaleNamespaceMap` with its key union. `LocaleDictOf`, `Translate`, `TranslateNS` and `PropsLocale` keep namespace keys typed. `t` looks in the owning namespace with common fallback, then uses a stable key fallback. Missing preferred language follows supported browser languages in order, then English. It does not use language-substring checks.

Static navigation and plugin metadata remain `LocalizedText` until the Renderer calls `text`. Runtime language changes notify already mounted views, including settings, dialogs and menus. Existing interaction drafts stay mounted. Common strings live only in the common dictionary; Feature copy remains beside its owner.

The `locale` schema has `preference?: 'en' | 'zh'` and selects `home`. The General settings selector calls `clientConfig(ctx, LocaleConfigSchema, 'locale', 'home')`. There is no separate JSON preference file and no defaults forwarding service.

## 本地化

Locale 负责客户端字典、当前语言和翻译。各功能注册自己的中英文字典，并通过 `LocaleNamespaceMap` 声明可用键。Renderer 注入命名空间绑定的 `t` 和静态元数据解析函数 `text`；功能不得复制公共字符串或把已翻译文本缓存在共享状态中。

语言偏好是 `locale` Host 条目的普通 Config 字段，写入 Harness Home 的 `cordis.patch.yml`。未设置时按浏览器语言顺序匹配支持的语言，最终回退英语。切换语言会更新已打开的设置、弹窗和菜单，保持它们的实例与未保存草稿。
