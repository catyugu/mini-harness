# 宿主进程

[English](README.md) | 中文

Host 独占 Home，启动选定的 [Profile](../profile/README.zh.md)，处理经过认证的本地状态与停止请求，并协调信号、关停和释放。只读检查不占用租约，包操作和模板替换则必须独占。

启动器组合声明式命令行选项，不读取插件资源。使用 `--detached` 时，只有子进程激活组合。父进程等待认证通过的就绪信号或失败结果，不启动第二套依赖图。插件通过 `harness/status` 提供状态。参见[启动和停止](../../../docs/user/getting-started.zh.md)。
