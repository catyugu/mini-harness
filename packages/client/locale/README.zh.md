# 语言与词典

[English](README.md) | 中文

[设置](../../settings/README.zh.md)通过 `services/harnessLocale` 提供生效的语言偏好。常规设置写入 Harness Home 下 `cordis.patch.yml` 中自己的条目，ID 不限于 `locale`。未指定偏好时，浏览器按语言列表选取第一个支持的语言，最后回退到英语。没有显式偏好时，Host 无法推断浏览器的语言。

## 添加文案

在功能包内注册两份词典，扩充 `LocaleNamespaceMap`。翻译词典用 `@catyugu/mini-harness/client-locale/client` 的 `LocaleDictOf` 检查；插槽消费者使用 `ui-slots` 的 `Translate`、`TranslateNS` 或 `PropsLocale`。渲染器注入的 `t` 处理命名空间消息，`text` 负责按需解析 `LocalizedText` 元数据。只共享确实通用的文案。两种语言的插值参数名必须一致。

不要把已翻译的标签缓存在共享状态中。切换语言会更新已挂载的对话框、菜单和设置，同时保留草稿。运行时回退到公共词典或键名不等于完成翻译。在仓库执行 `pnpm run check:i18n` 检查。双语插件示例见[任务笔记](../../../examples/task-notes/README.zh.md)。

Host 根入口提供 `harnessLocale`。从 `@catyugu/mini-harness/client-locale/shared` 获取 `LocaleConfigSchema`；Schema 和浏览器服务类型均不会启动插件。
