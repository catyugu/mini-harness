# 智能体工作说明

[English](AGENTS.md) | 中文

mini-harness 是由 Cordis 插件组合而成的单一 npm 发行包。私有工作区包划分职责边界，不是独立产品。

## 编辑前

- 阅读[架构](docs/architecture.zh.md)和[包索引](docs/packages.zh.md)。核对所属 README、子系统说明、公开契约、模式、实现和测试。
- 阅读并遵守强制性的[核心准则](docs/core-guidelines/README.zh.md)。审查时引用规则编号，可机械检查的新规则必须配套检查。
- 遵循[工程约定](docs/conventions.zh.md)、[代码风格](docs/code-style/README.zh.md)、[插件组合](docs/code-style/plugin-composition.zh.md)、[模块导入](docs/code-style/module-imports.zh.md)、[测试](docs/code-style/testing.zh.md)和[开发流程](docs/development.zh.md)。
- 每份第一方文档都遵循[双语文档规则](docs/AGENTS.zh.md)，包括本说明。

## 修改

- 从 `main` 建分支，向该分支提交范围明确的拉取请求。使用原生服务、副作用和 YAML Profile。底层保持业务中立，可变状态只归唯一所有者。安装插件与内置插件同等对待。
- 删除过时的路径、测试、契约和文档。代码和注释使用英语。API、配置、归属、生命周期或可见行为变化时，在同一改动中更新两种语言。
- 逐篇审阅译文后才能更新配对记录。运行 `pnpm run doc-sync`、`pnpm run check:i18n` 和针对性的行为检查。不要增加无关的 CI 任务或矩阵。只报告实际执行过的测试。
