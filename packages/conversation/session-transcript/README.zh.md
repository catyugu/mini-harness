# session-transcript

[English](README.md) | 中文

读写用户、助手和工具消息对应的对话记录。从存储记录读取消息身份，不从版式或时间戳推导。

- Host：`@catyugu/mini-harness/session-transcript` (`transcriptNamespace`, `isUserRecord`)。

`firstUserInput(log)` 按日志顺序返回第一条有身份的用户提交，包括条目 ID 和展示文本（输入的文字或标签）。标题插件核对身份后才使用文本。
