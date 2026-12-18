# conversation-stream

[English](README.md) | 中文

定义会话客户端交换的快照和有序更新。发现序号缺口时重新读取快照，不猜测丢失事件。

- Node 与浏览器：`@catyugu/mini-harness/conversation-stream` (`messageModes`, `applySessionEvent`)。
- 线格式校验: `@catyugu/mini-harness/conversation-stream/shared` (`HistoryPositionSchema`).

消息与时间线条目从 `HistoryEntrySchema` 推导。有序镜像更新使用 `SessionDelta`；发布者分配序号前使用 `StreamEvent`。
