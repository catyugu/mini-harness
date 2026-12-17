# workspace-links

English | [中文](README.zh.md)

Resolves workspace links in Markdown. The browser listener shares the rendered content’s lifetime. Its destination keeps the caller's workspace and, if present, session; switching providers never widens that scope.

- Browser: `@catyugu/mini-harness/workspace-links` (`workspaceLinkPath`, `bindMarkdownNavigation`).
- Browser: `@catyugu/mini-harness/workspace-links/client` owns the optional `miniFileTree` contract. The tree implements `open(path, scope)`; callers can observe availability through `workspaceDirectories(ctx)`.
- Shared: `@catyugu/mini-harness/workspace-links/shared` defines `WorkspaceFileScope` and `WorkspaceFilePath`, along with `workspaceFileInput(path)` for the corresponding request. It also provides the Markdown link guidance contributed by the File Preview Host Entry. It has no DOM dependency.
