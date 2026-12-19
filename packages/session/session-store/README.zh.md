# session-store

[English](README.md) | 中文

定义可替换会话后端的快照、读写器和预留契约。后端选择文件锁或事务，并必须履行写入器生命周期契约。后端按目录顺序发布只读 ID 索引，并在公开每一版目录前校验归属关系。

- Host：`@catyugu/mini-harness/session-store` (`SessionSnapshot`, `SessionSnapshotInput`)。
