# 文档索引

[English](README.md) | 中文

英文和简体中文同步维护。点击各标题下的链接可在同一主题切换语言。已安装的[文档工具](../packages/documentation/README.zh.md)支持空调用查看版本，也可使用带语言前缀的地址，例如 `zh/services/harnessTools` 或 `en/modules/tools/ToolPort`。使用返回的地址继续阅读。

## 使用 mini-harness

- [安装、启动、管理对话和停止](user/getting-started.zh.md)
- [配置归属](configuration.zh.md)与 [Profile 语法](profiles.zh.md)
- [命令行模式](../packages/app/headless/README.zh.md)与[安全说明](../SECURITY.zh.md)

## 扩展 mini-harness

- [创建插件](cookbook/creating-a-plugin.zh.md)、[打包](plugins.zh.md)并[运行示例](../examples/README.zh.md)。
- [添加工具](cookbook/adding-a-tool.zh.md)、[接入模型](cookbook/adding-a-model-provider.zh.md)或[委派子智能体](cookbook/adding-a-subagent-provider.zh.md)。
- [添加界面组件](cookbook/adding-a-ui-component.zh.md)或[设置页](cookbook/adding-a-settings-page.zh.md)。

## 系统参考

- [架构与术语](architecture.zh.md)、[包索引](packages.zh.md)和 [Cordis](cordis.zh.md)
- [组合](subsystems/composition.zh.md)、[作用域提供者](scoped-providers.zh.md)和[执行](subsystems/execution.zh.md)
- [会话与工作区](subsystems/sessions.zh.md)和[原生存储](session-log.zh.md)
- [浏览器组合](subsystems/frontend.zh.md)和[传输](subsystems/transport.zh.md)

## 维护仓库

在检出目录遵循 `CONTRIBUTING.md` 和 `docs/AGENTS.md` 中的规则。核对双语正文与命令后，才能执行 `pnpm run doc-sync --write <pair>`。用 `pnpm run doc-sync --list` 查看状态，`pnpm run doc-sync` 检查所有配对，`pnpm run check:i18n` 检查运行时词典。这些检查不要求构建产品，摘要也不能证明翻译质量。
