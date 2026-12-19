# 终端

[English](README.md) | 中文

`terminal` 条目提供 `shell` 和持久终端。两者共用对话工作目录（工作区根目录或启动目录）、解释器配置、输出预算和可选的[审批](../../approval/approval/README.zh.md)机制。在**插件 → 终端**修改解释器和限制。停用终端会关闭已有终端并移除两类工具。

## 单次命令

Windows 默认使用 CMD，POSIX 默认使用 `sh`。用 `shell` 选择可用解释器，或在 `config.executables` 指定路径，例如 `executables: { bash: /opt/bin/bash }`。显式路径无效时不会改用别的解释器。默认 `timeoutMs` 为 120000，`maxOutputBytes` 为每路 64000 字节。超出的 UTF-8 输出写入 `stdoutOverflow` 和 `stderrOverflow` 指向的临时文件。

Windows 将 CMD 设为代码页 65001，并为 Python 和 PowerShell 配置 UTF-8。每条管道独立选择解码器；混合编码可能需要显式配置程序。停止和中断会取消前台工作并等待[进程服务](../../process/process/README.zh.md)收尾。终止失败会报错，不能算取消成功。强制结束管道读取会报告 `outputComplete: false` 和 `truncated: true`。独立工作请使用[后台任务](../../background/background/README.zh.md)，让进程在该任务的前台运行。

## 持久终端

1. `terminal_open` 返回对话内的 ID 和初始修订号 0。先读取提示符，再发送输入。`terminal_list` 列出运行中和已退出的终端，合计最多保留八个。支持交互终端时，打开前后均按工具策略提供五项工具；失去创建能力后，仅当本会话仍有终端时保留管理工具。
2. `terminal_send` 写入原始输入，用 `\r` 回车，用 `\x03` 中断前台程序。每次发送会等待新输出。`terminal_read` 携带上次修订号时等待变化，不携带时返回当前画面。每次快照替代上次结果。取消等待不会撤销已写入的输入。
3. `terminal_close` 释放画面和进程。已退出的终端在关闭前保留最后的画面。Run 结束或浏览器断开不影响终端，删除会话、卸载提供者或重启应用会结束终端。

## 权限边界

`terminal-approval-policy` 在调用方作用域内判断单次命令和打开终端的操作。默认策略要求审批识别出的危险命令和交互终端的开启。允许打开终端即允许后续输入。切换到只读会关闭受影响的终端。从完全信任切回标准模式会关闭在完全信任下打开的终端。关闭提示或信任命令都不能绕过[工具权限](../../tools/tool-policy/README.zh.md)。

根入口不再提供共享契约：原先从 `@catyugu/mini-harness/terminal` 导入的 Schema、端点契约和类型应改从 `@catyugu/mini-harness/terminal/shared` 导入。根入口只负责激活 `terminal-web` 的 Host 路由适配器。
