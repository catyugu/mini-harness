# session-record-view

[English](README.md) | 中文

为读者验证并投影记录呈现。不打开底层历史文件，也不拥有正在进行的执行。

- Host：`@catyugu/mini-harness/session-record-view` (`recordOwner`, `displayContent`, `validateRecordPresentation`)。

用 `recordOwner` 取得产生记录的激活实例的稳定身份，再用 `ownedRecord` 验证并快照它的实时展示记录。
