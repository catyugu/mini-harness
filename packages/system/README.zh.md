# 进程、终端与审批

[English](README.md) | 中文

进程提供方管理操作系统资源，终端插件在此基础上提供 Shell 操作。审批可以拦下请求，但不能越过工具权限限制。

| 子包                                          | 职责                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| [process](process/README.zh.md)               | 启动原生进程和伪终端并管理其生命周期。                                               |
| [terminal](terminal/README.zh.md)             | 选择解释器，向对话提供命令执行和持久终端。                                           |
| [approval](terminal/approval/README.zh.md)    | 管理审批提示、截止时间和会话内记住的授权。                                           |
| [terminal-http](terminal-http/README.zh.md)   | 通过当前终端列出可用的 Shell 类型，不启动进程。                                      |
| [approval-http](approval-http/README.zh.md)   | 列出待处理审批，将决定交给对应作用域的审批所有者，本身不授予权限。                   |
| [workspace-http](workspace-http/README.zh.md) | 提供工作区注册、查询与移除的 HTTP 接口，并挂载工作区视图；工作区身份仍归工作区服务。 |

使用[进程契约](process/README.zh.md)编写调用方；[本机进程后端](native-process/README.zh.md)拥有平台相关的启动和终止行为。
