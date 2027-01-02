# conversation-view

[English](README.md) | 中文

从浏览器服务渲染对话记录和输入框。通过客户端插槽契约提供页脚或编辑器，不要为了声明贡献而导入页面实现。

- `@catyugu/mini-harness/conversation-view/client` 提供浏览器可用的 `composerSlot` 描述及 `MessageFooterTarget`、`MessageFooterContext` 类型。向 `composerSlot.name` 注册操作，视图挂载的也是这份声明。
- 浏览器：`@catyugu/mini-harness/conversation-view/frontend/browser`。

所有工作区都在根下并列显示，即使目录互相嵌套。在同一工作区内拖动顶层对话，或在同一父对话下拖动子对话，即可连同子树一起调整顺序。当前浏览器会记住排序，新对话排在前面。拖动前请清空搜索并退出批量选择。 批选仅作用于当前搜索结果，不包括仅用于显示层级的祖先。删除是永久的，也会删除被隐藏的后代。若删除被拒绝且你没有转到别处，界面会恢复原会话。
