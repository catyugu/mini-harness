# 宿主进程

[English](README.md) | 中文

Host 每次启动 [Profile](../profile/README.zh.md) 都生成新的 ID。在规范化的 Home 目录中，`instances/<id>.json` 私下保存回环控制端点和独立随机密钥。活动进程持有 `instances/<id>.lease`。发现时核验活动端点，租约空闲才允许清理崩溃残留。ID 可以公开，不能用作凭据。PID 和 Profile 都不能指定控制目标。

启动只在初始化和发布启动中状态时持有 `.admission.lock`，在插件激活前释放。包操作和模板替换在整个离线修改期间持锁，遇到活动实例或无法核验的所有者则拒绝。普通检查不要求独占 Home。共享状态由各资源所有者协调，不归 Host 管理。

启动器组合声明式命令行选项，不读取插件资源。使用 `--detached` 时，只有子进程激活组合。父进程等待认证通过的就绪信号或失败结果，不启动第二套依赖图。插件通过 `harness/status` 提供状态。参见[启动和停止](../../../docs/user/getting-started.zh.md)。
