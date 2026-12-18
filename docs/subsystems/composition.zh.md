# 应用组合

[English](composition.md) | 中文

[Host](../../packages/app/host/README.zh.md) 登记每个实例，并确保离线维护与活动实例互斥。[Profile](../../packages/profile/profile/README.zh.md) 创建根 Context 并启动选定的 [YAML 组合](../profiles.zh.md)。Include 和 Loader 各司其职：前者解析和写入各层，后者管理条目树。

1. 启动器选择 Profile。普通检查只读；启动、包操作和模板替换要求独占访问。依赖就绪后，[Cordis](../cordis.zh.md) 激活使用者。
2. [作用域提供者](../scoped-providers.zh.md)把领域标识和祖先关系映射为分组。相应 Fiber 管理产生的子项。
3. 编辑器在 Loader 队列中核对条目版本。候选配置在持久化前必须协调根条目及作用域条目，并满足 Profile 要求。失败会回滚运行时改动。
4. Web 应用根据活跃贡献和显式选择发布浏览器入口。浏览器运行独立的插件图。公开配置镜像跟随 Host 身份，不依赖该入口列表。
5. 关机时停止受理，等待工作和请求收尾，关闭 Loader，由 Fiber 释放所属副作用。
