# 会话助手

[English](README.md) | 中文

仅在浏览器运行的 `session-helper` 条目向 `conversation.message-footer` 添加操作。它没有 Host 服务或配置。[对话](../../conversation/conversation/README.zh.md)提供消息目标和输入框，[会话](../../session/sessions/README.zh.md)校验分支身份。

- **复制消息**通过浏览器剪贴板复制用户原文或助手的完整一轮回复。
- **编辑消息**把已持久化的用户消息和原上传文件恢复到草稿。提交时发送编辑后的完整附件列表、`sourceEntryId` 和 `expectedLeafId`。叶节点已变化会引发冲突。编辑成功会创建另一条分支，不覆盖原分支。
- **从此处分支对话**将截至助手完整一轮回复的历史复制为新的根对话，并保留对其中附件的访问。

通过 `@catyugu/mini-harness/conversation/client` 添加操作。命令留在控制器内，视图只接收翻译后的标签和回调。撤销注册会结束操作的视图生命周期，但已有草稿仍归输入框管理。

独立的 Host 条目 `session-export` 导出完整会话树，不需要上传或历史附件插件。若导出中有附件引用却读不到原件，则明确报错。
