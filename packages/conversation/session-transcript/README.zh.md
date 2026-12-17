# session-transcript

[English](README.md) | 中文

读写用户、助手和工具消息对应的对话记录。从存储记录读取消息身份，不从版式或时间戳推导。

- Host：`@catyugu/mini-harness/session-transcript` (`transcriptNamespace`, `isUserRecord`)。

标题提供方通过 `firstInputText(log, entryId)` 读取日志中第一条有身份的用户输入。投影只读日志，不能改写会话标题。
