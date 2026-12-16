# 文档规则

[English](AGENTS.md) | 中文

全部第一方 Markdown 都必须双语，包括根目录和维护文档、指南、包及插件 README、示例和新主题。英语与简体中文同等重要，可从任一侧开始，在同一 PR 交付两版。另一种语言的摘要不能代替译文。不翻译引入的第三方原文、许可证、第三方声明、代码或类型声明数据。生成导航的说明须双语，机械数据只保留一份。

## 配对

将 `foo.md`、`foo.zh.md` 和 `foo.i18n.yaml` 放在同一目录。唯一的一级标题后紧跟语言切换段落。英文版写 `English | [中文](foo.zh.md)`，中文版写 `[English](foo.md) | 中文`。普通站内链接保持当前语言，并指向对应标题。移动或删除文档时同时处理两份正文、配对记录和入链。

两侧的标题顺序和层级、列表、表格、链接、行内命令及标识符须对应。代码围栏和共用生成区保持一致。按语义翻译，不要求逐句照搬。术语使用条目（Entry）、激活实例（Fiber）、作用域（scope）、契约（contract）和投影（projection）。产品标识符与命令行输出保留原文。界面标签以当前词典为准。

## 审阅与记录

```sh
pnpm run doc-sync --list
pnpm run doc-sync docs/cookbook/adding-a-tool.md
# Only after reviewing both texts and resolving structural errors:
pnpm run doc-sync --write docs/cookbook/adding-a-tool.md
pnpm run doc-sync
pnpm run check:i18n
```

`--list` 只列状态。指定路径检查一对，不带参数检查发现的全部配对。依据实际命令行、公开类型、模式、界面、示例和测试核对两侧正文。比较前提、默认值、副作用、取消、错误和卸载。先格式化两份文档，随后只对已审阅的这一篇执行 `--write`。结构错误会阻止写入。CI、构建和格式化均不能确认翻译。禁止批量刷新摘要或在构建时调用翻译服务。

用英文标题的短标识路径定位各节。前言使用 `/`，路径重名从 `~2` 开始。记录以 `en` 和 `zh` 分别保存两侧规范化 Markdown（含标题）的 SHA-256 前 16 位十六进制数字。切换链接、代码围栏和生成块另行处理。没有剩余块时不记。摘要只能发现改动，不能证明事实和语义一致。

运行时词典由独立检查核对导出的语言元数据、浏览器键和插值占位符。缺译不能依赖回退。参见[语言设置](../packages/client/locale/README.zh.md)。

## 每项事实只有一个权威来源

- 公开签名和校验以导出声明与模式为准。不明显的生命周期保证写在所属 JSDoc。不要另建 API 表。
- 包 README 说明职责、最小公开用法、依赖、失败和释放。库记录函数，界面功能记录贡献，组合包说明解析流程。不要套用固定模板。
- 协调关系写入[子系统指南](README.zh.md)，命令写入用户指南，构建检查写入[开发流程](development.zh.md)。复用[安装验证的示例](../examples/README.zh.md)，区分可运行工程和示意片段。
- 规范性要求写在[核心准则](core-guidelines/README.zh.md)和[代码风格](code-style/README.zh.md)。另行描述已实现行为。发行文档的链接必须在安装包中可达，不依赖私有源码树。
