# Git 差异

[English](README.md) | 中文

在工作区面板打开 **Git 更改** 并选择文件。注册的工作区必须是仓库根目录，且 `git` 可用。如果选择的是子目录、缺少可执行文件或不是仓库，界面会说明原因，不会显示空列表。Web 条目 `git-diff` 独立于预览加载 `@catyugu/mini-harness/git-diff`。

## 只读检查

公开契约见 `@catyugu/mini-harness/git-diff/shared`。这些操作不会暂存、提交或检出文件。

| 请求                                        | 结果                                   |
| ------------------------------------------- | -------------------------------------- |
| `GET /api/workspaces/:id/files/changes`     | 可用状态、路径、双列状态码和截断标记   |
| `GET /api/workspaces/:id/files/diff?path=…` | 暂存区与工作树差异，或未跟踪文件的文本 |

请求使用作用域内的[文件访问](../files/file-access/README.zh.md)和[进程](../process/process/README.zh.md)服务，按字面路径读取并限制 Git 输出，不调用外部差异或文本转换程序。标签页按工作区和规范路径共享读取。再次刷新或关闭最后一个标签页会取消尚未完成的工作。在失效通知、窗口聚焦、标签激活或手动请求时刷新，不持续监听 Git。
