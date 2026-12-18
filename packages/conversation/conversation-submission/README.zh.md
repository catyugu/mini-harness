# conversation-submission

[English](README.md) | 中文

描述已认证输入目标，并区分发送、修改和重试。复用消息及来源记录的身份，不从 HTTP 请求推测。

- 仅类型：`@catyugu/mini-harness/conversation-submission` (`InputTarget`, `RunSubmission`)。

同步事件 `conversation/compose` 仅在已认证的提交过程中，将客户端持有的引用解析为输入部分；回放不会再次解析。
