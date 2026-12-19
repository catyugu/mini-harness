# 进程

[English](README.md) | 中文

从 `@catyugu/mini-harness/process` 导入进程契约和有界等待函数 `timedOut(work, ms)`，通过[本机提供方](../native-process/README.zh.md)获取端口；注入 `harnessProcess` 来使用原生进程和终端。提供可执行文件、参数和工作目录，显式指定的 `env` 会替换继承的环境。[终端](../../terminal/terminal/README.zh.md)负责选择解释器、限制输出和管理对话中的终端 ID。

## 退出不等于释放

- `start(command, signal?)` 返回可写输入流及独立的输出流和错误流。并行读取两路输出，写完后结束输入。`finished` 只报告直接子进程退出。等待 `waitForExit()` 才能确认管理范围已空且 I/O 已释放。仅取消这次等待会返回假。`outputComplete` 区分正常读完和强制收尾。启动和终止错误通过拒绝承诺上报，不伪造退出状态。
- 可选的 `startTerminal(command, signal?)` 返回固定尺寸的伪终端，合并为一路 UTF-8 输出。运行时持续读取。输入关闭后 `write` 返回假。伪终端的 `finished` 成功时包含 I/O 释放；终止失败会拒绝承诺，提供者仍继续清理原生资源。

## 管理范围与生命周期

`process` 的 Fiber 在卸载时取消并等待所属资源释放。直接进程退出或被取消后会清理其余普通子孙进程。POSIX 先向进程组发送 SIGTERM，必要时宽限三秒再发送 SIGKILL。主动离开进程组的进程不在保证范围内。Windows 在恢复挂起的进程之前将其加入关闭即终止的 Job，并确认其中没有活动进程。缺少原生 Job 支持时启动失败。

退出后等待管道读完的时间上限为三秒。普通进程终止与 I/O 共享十秒预算；无法确认释放时会报告失败，再在有限时间内尝试清理。伪终端只能尽力清理：Windows 先结束 shell 进程树，再关闭 ConPTY；POSIX 用 `ps` 枚举子孙进程并从叶节点开始终止。这并不是隔离机制。

## 安装

保留间接依赖中的可选包，以便 `@lydell/node-pty` 选择对应平台的二进制文件。Windows 还使用基于锁定版 Koffi 绑定的私有执行程序。Job 支持需要 x64 或 arm64 的 Windows 10、Server 2016 或更新系统。ConPTY 释放的变通处理仅针对锁定的原生库，不属于公开 API。
