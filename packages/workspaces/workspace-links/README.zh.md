# workspace-links

[English](README.md) | 中文

解析 Markdown 中的工作区链接。浏览器监听随内容一起释放。打开目标时保留调用方的工作区和可选会话；替换插件不会扩大这个范围。

- 浏览器：`@catyugu/mini-harness/workspace-links` (`workspaceLinkPath`, `bindMarkdownNavigation`)。
- 浏览器：`@catyugu/mini-harness/workspace-links/client` 定义可选的 `miniFileTree` 契约。文件树实现 `open(path, scope)`；调用方可用 `workspaceDirectories(ctx)` 观察它是否可用。
- 共享：`@catyugu/mini-harness/workspace-links/shared` 定义 `WorkspaceFileScope` 和 `WorkspaceFilePath`，由 `workspaceFileInput(path)` 转成对应的请求参数。这里还提供由文件预览 Host 条目注册的 Markdown 链接提示，不依赖 DOM。
