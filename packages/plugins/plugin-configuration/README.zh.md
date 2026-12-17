# plugin-configuration

[English](README.md) | 中文

定义带版本的插件配置读取、写入与恢复请求。目标判断和写入授权由设置模块处理，本包负责通信契约和客户端配置编辑器。

- Node 与浏览器：`@catyugu/mini-harness/plugin-configuration/shared` (`ConfigSnapshotSchema`, `ConfigSnapshot`)。

- 浏览器：`@catyugu/mini-harness/plugin-configuration/client`（`clientConfig`, `SettingsFormModel`）。

`miniConfig.resolve(entryId)` 独立于浏览器条目列表和设置窗口，跟踪指定 Host 条目。移除所有者会发布缺失状态，编辑值只更新其来源。`clientConfig` 按共享模式校验，区分当前值、继承值和本层写入值。保存时携带已接受的版本。参见[设置](../../settings/README.zh.md)。
