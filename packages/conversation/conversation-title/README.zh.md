# 对话标题

[English](README.md) | 中文

`default-conversation-title` 根据首次提交的用户输入生成确定性标题。独立条目 `conversation-title` 会请该次输入所选的模型生成短标题。它只发送最多 2,000 个原文字符或首个附件名，不发送工具、文件内容或对话历史。Web 默认启用，Headless 默认停用。

停止 Run 不会停止标题生成。在“设置 → 内置插件”停用该插件会取消其请求。重新启用只影响后续首次输入。请求失败时保留确定性标题。[会话服务](../../session/sessions/README.zh.md)防止迟到的结果覆盖手动修改或恢复已删除的对话。
