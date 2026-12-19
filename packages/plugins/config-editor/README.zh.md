# config-editor

[English](README.md) | 中文

定义带版本的插件配置读取、写入与恢复请求。目标判断和写入授权由设置模块处理，本包负责通信契约和客户端配置编辑器。

- Node 与浏览器：`@catyugu/mini-harness/config-editor/shared` (`ConfigSnapshotSchema`, `ConfigSnapshot`)。

- 浏览器：`@catyugu/mini-harness/config-editor/client`（`clientConfig`, `SettingsFormModel`）。

`miniConfig.resolve(entryId)` 独立于浏览器条目列表和设置窗口，跟踪指定 Host 条目。移除所有者会发布缺失状态，编辑值只更新其来源。`clientConfig` 按共享模式校验，区分当前值、继承值和本层写入值。编辑器随远端服务加载，保存时携带请求层的版本，而不是另一层的发布版本。字段改回原值不会新写覆盖；显式恢复则会删除该字段的覆盖。表单草稿由模型持有：一个视图退订不会丢弃其他视图的编辑；最后一个视图退订或所有者停止时才清理草稿。参见[设置](../../settings/README.zh.md)。 数值控件可展开 `actions.number(field, limits)` 并提供本地化标签；字段值与稳定的编辑、重置回调均归表单所有。
