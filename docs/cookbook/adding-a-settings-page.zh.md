# 添加插件设置

[English](adding-a-settings-page.md) | 中文

以[任务笔记工程](../../examples/task-notes/README.zh.md)为例。只与客户端共享公开字段。页面编辑的是 Profile 中的条目，不另外维护配置文件。

## 区分可见与可编辑

[共享 Schema](../../examples/task-notes/src/shared.ts) 中的 `author` 只标了 `x-public: true`，因此公开但只读。`label` 还标了 `x-editable: true`，所以允许编辑。两个标记都作用于整个顶层字段。缺少 `x-public: true` 时，即使标了可编辑，字段也不会公开。

[Host](../../examples/task-notes/src/plugin.ts) 先补上私有的 `credentialKey`，再调用 `@catyugu/mini-harness/plugin-config` 的 `defineConfig`。私有默认值不能打进浏览器包，凭据应交给插件密钥服务保存。参见 `modules/plugin-config/defineConfig`。只有所有字段都公开且可编辑时才用 `publicConfigSchema`。通过 `apply(ctx, config)` 或 `ctx.fiber.effectiveConfig` 读取已接受的值。

## 只建立一次表单绑定

在[浏览器初始化](../../examples/task-notes/src/web.tsx)中调用 `@catyugu/mini-harness/plugin-configuration/client` 的 `clientConfig(ctx, ConfigSchema)`。编辑其他所有者或 Harness Home 时显式传入 `entryId` 和 `target`。用字段规格和 Fiber 信号创建一个 `SettingsFormModel`，通过 `store` 共享，组件即可收到 `useStore`、`actions` 和语言辅助函数。

独立页面用 `settings.section`，具有稳定 ID 的常规偏好用 `settings.general.item`，条目详情用 `settings.plugin` 和 `key: config.id`。用 `miniSlots.inject` 绑定可选插槽。`SettingsForm` 展示操作和反馈，`ConfigField` 展示文本、校验、覆盖状态和重置操作。二者都不负责持久化。

## 验证冲突与恢复

首次编辑时记录已接受的版本。保存时仅把暂存修改应用到原有覆盖层。重置字段会删除对应覆盖。版本冲突时保留草稿，保存或恢复成功后清空草稿，离开表单则丢弃草稿。请验证重载后配置仍在、重置后恢复继承值、切换语言时草稿保留、停用后页面消失。详见[设置](../../packages/settings/README.zh.md)。

在 Inspect 中查看 `plugins/<id>/config`。可编辑字段的 `writeTargets` 表示声明允许的写入层，不代表本次请求已获得授权。缺少 `x-config-target` 时可写 `home` 或 `profile`；用错误的目标保存必须失败，不能默默改写另一层。
