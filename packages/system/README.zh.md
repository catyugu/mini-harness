# 进程、终端与审批

[English](README.md) | 中文

进程提供方管理操作系统资源，终端插件在此基础上提供 Shell 操作。审批可以拦下请求，但不能越过工具权限限制。

| 子包                                       | 职责                                       |
| ------------------------------------------ | ------------------------------------------ |
| [process](process/README.zh.md)            | 启动原生进程和伪终端并管理其生命周期。     |
| [terminal](terminal/README.zh.md)          | 选择解释器，向对话提供命令执行和持久终端。 |
| [approval](terminal/approval/README.zh.md) | 管理审批提示、截止时间和会话内记住的授权。 |

使用[进程契约](process/README.zh.md)编写调用方；[本机进程后端](native-process/README.zh.md)拥有平台相关的启动和终止行为。
