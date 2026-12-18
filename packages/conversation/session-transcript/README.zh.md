# session-transcript

[English](README.md) | 中文

读写用户、助手和工具消息对应的对话记录。从存储记录读取消息身份，不从版式或时间戳推导。

- Host：`@catyugu/mini-harness/session-transcript` (`transcriptNamespace`, `isUserRecord`)。

`firstUserInput(log)` 按日志顺序返回第一条有身份的用户提交，包括条目 ID 和展示信息。标题插件先核对条目 ID，再取提交的文本或标签。
