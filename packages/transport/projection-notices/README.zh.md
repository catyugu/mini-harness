# projection-notices

[English](README.md) | 中文

持有进程内修订号和订阅。浏览器客户端负责变更流重连；每个消费者从自己所属的数据源重新读取。

- Node 与浏览器：`@catyugu/mini-harness/projection-notices/shared` (`ProjectionNoticeSchema`, `ProjectionNotice`)。
- Host：`@catyugu/mini-harness/projection-notices` (`ProjectionPort`)。
- 浏览器：`@catyugu/mini-harness/projection-notices/client` (`observeChanges`)。
