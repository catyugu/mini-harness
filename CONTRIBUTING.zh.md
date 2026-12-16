# 贡献指南

[English](CONTRIBUTING.md) | 中文

先读[架构](docs/architecture.zh.md)、[包索引](docs/packages.zh.md)和[工程约定](docs/conventions.zh.md)。独立安装的扩展请从[创建插件](docs/cookbook/creating-a-plugin.zh.md)开始。

1. 从 `main` 创建分支。找到责任归属，测试行为而非私有实现细节。涉及数据、执行或插件信任时审阅[安全说明](SECURITY.zh.md)。
2. 在本次 PR 同步更新受影响的每篇指南和包 README 的英文及简体中文版。可从任一语种开始。遵循[文档规则](docs/AGENTS.zh.md)；摘要不能代替译文审阅。
3. 按[开发流程](docs/development.zh.md)构建并验证。说明可见行为、归属变化、已运行的命令和剩余限制。合并前检查已有 CI。

## 审阅一对文档

```sh
pnpm run doc-sync --list
pnpm run doc-sync docs/cookbook/adding-a-tool.md
# Only after reviewing both texts and resolving structural errors:
pnpm run doc-sync --write docs/cookbook/adding-a-tool.md
pnpm run doc-sync
pnpm run check:i18n
```

写入记录前核对两语的实际命令、标识符、副作用和示例。随后重新运行全量只读检查。运行时词典独立于 Markdown，需要保持键和占位符一致。
