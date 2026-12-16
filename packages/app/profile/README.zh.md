# 运行配置

[English](README.md) | 中文

Profile 是命名的 Cordis 组合及其 npm 环境和清单策略。本包定位并初始化它、解析模块，负责启动与关闭。Include 组合并持久化 YAML，Loader 激活条目。Profile 不依赖 Host。

命令行在激活前检查生效的声明，并导入选中的 Host 模块以收集选项。解析规则、必需能力和可见开关见 [Profile 指南](../../../docs/profiles.zh.md)。

嵌入方准备 Profile，使用共享持久状态时需要独占其 Home。`bootProfile()` 返回根 Context 和异步 `close()`。启动时先检查激活失败和必需能力，再进入就绪、启动、打开阶段。关闭时依次停止准入、静默、等待在途工作结束并销毁依赖图。插件通过 `harnessLaunch` 读取不可变启动信息并请求关闭。
