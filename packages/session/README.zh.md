# 会话历史与存储

[English](README.md) | 中文

分支、隶属于父会话的子会话和磁盘文件各有自己的生命周期。更换存储方式无需改变会话身份规则。

| 子包                                          | 职责                                                       |
| --------------------------------------------- | ---------------------------------------------------------- |
| [sessions](sessions/README.zh.md)             | 管理会话身份、祖先关系、历史分支、资源生命周期和删除流程。 |
| [session-fs](session-fs/README.zh.md)         | 将目录和 JSONL 历史写入磁盘。                              |
| [session-export](session-export/README.zh.md) | 流式导出可移植会话历史及其引用的原件。                     |
| `session-data`                                | 会话元数据及其传输格式。                                   |
| `session-log`                                 | 历史记录及读写端口。                                       |
| `record-presentation`                         | 记录展示和实时呈现契约。                                   |
| `session-record-view`                         | 校验展示信息并投影可见记录。                               |
| `session-store`                               | 可替换的持久化契约及快照校验。                             |
| `session-jsonl`                               | 文件后端和可移植导出使用的版本化 JSONL 历史编码。          |
| `session-projection`                          | 会话日志的增量投影。                                       |
| `session-http`                                | HTTP 适配器及共享端点定义。                                |

- [client-sessions](client-sessions/README.zh.md): 持有各会话独立的镜像，包括界面未选中的会话。
- [record-owner](record-owner/README.zh.md): 从产生记录的 Fiber 获取稳定的记录归属。
- [session-event](session-event/README.zh.md): 已发布会话事件的身份与解码。
- [session-event-delivery](session-event-delivery/README.zh.md): 分支内的事件投递与确认。
- [session-selection](session-selection/README.zh.md): 持有当前工作区、会话选择及其访问生命周期。

[session-title](session-title/README.zh.md) 命名首条输入；可选的 [ai-session-title](ai-session-title/README.zh.md) 生成简短标题。手动标题由 Sessions 保护。
