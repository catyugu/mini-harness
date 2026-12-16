# 添加插件设置

[English](adding-a-settings-page.md) | 中文

以[任务笔记工程](../../examples/task-notes/README.zh.md)为例。Host 校验、公开字段和客户端类型共用一份 Schema。页面编辑的是 Profile 中的条目，不另外维护配置文件。

## 只开放应由用户编辑的字段

[共享 Schema](../../examples/task-notes/src/shared.ts)使用 `@catyugu/mini-harness/platform/config` 的 `publicConfigSchema` 包装 TypeBox 对象，再交由 Host 的 `defineConfig` 处理。若有私有或只读字段，逐个标注。不要公开凭据。`apply(ctx, config)` 收到的是已验证的值。原地更新处理函数可以读取 `ctx.fiber.effectiveConfig`。

## 只建立一次表单绑定

在[浏览器初始化](../../examples/task-notes/src/web.tsx)中调用 `@catyugu/mini-harness/ui-runtime` 的 `clientConfig(ctx, ConfigSchema)`。编辑其他所有者或 Harness Home 时显式传入 `entryId` 和 `target`。用字段规格和 Fiber 信号创建一个 `SettingsFormModel`，通过 `store` 共享，组件即可收到 `useStore`、`actions` 和语言辅助函数。

独立页面用 `settings.section`，具有稳定 ID 的常规偏好用 `settings.general.item`，条目详情用 `settings.plugin` 和 `key: config.id`。用 `miniSlots.inject` 绑定可选插槽。`SettingsForm` 展示操作和反馈，`ConfigField` 展示文本、校验、覆盖状态和重置操作。二者都不负责持久化。

## 验证冲突与恢复

首次编辑时记录已接受的版本。保存时仅把暂存修改应用到原有覆盖层。重置字段会删除对应覆盖。版本冲突时保留草稿，保存或恢复成功后清空草稿，离开表单则丢弃草稿。请验证重载后配置仍在、重置后恢复继承值、切换语言时草稿保留、停用后页面消失。详见[设置](../../packages/settings/README.zh.md)。
