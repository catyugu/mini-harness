# conversation-view

[English](README.md) | 中文

从浏览器服务渲染对话记录和输入框。通过客户端插槽契约提供页脚或编辑器，不要为了声明贡献而导入页面实现。

- `@catyugu/mini-harness/conversation-view/client` 提供浏览器可用的 `composerSlot` 描述及 `MessageFooterTarget`、`MessageFooterContext` 类型。向 `composerSlot.name` 注册操作，视图挂载的也是这份声明。
- 浏览器：`@catyugu/mini-harness/conversation-view/frontend/browser`。
