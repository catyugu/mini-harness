# Add plugin settings

Use one shared object schema for Host validation, public-field declaration and the Client type. Compose the view through Renderer and persist through the existing Profile owner.

## 1. Declare public configuration

The [Task notes shared schema](../examples/task-notes/shared.ts) wraps a TypeBox object with `publicConfigSchema` from `@catyugu/mini-harness/plugin-api/config-schema`. The Host passes that object to `defineConfig` from `@catyugu/mini-harness/plugin-api/configuration`; its optional refinement enforces semantic rules. The helper marks properties as public and editable. Annotate fields individually when only part of the Config is public or writable. Keep credentials private.

Host `apply(ctx, config)` receives the validated native value. An in-place Host update handler may read `ctx.fiber.effectiveConfig`. The Client obtains a mirror of public values by Entry identity, not by receiving another Config argument.

## 2. Bind the view

In Client setup call `clientConfig(ctx, ConfigSchema)` from `@catyugu/mini-harness/ui-runtime`. Use the explicit `entryId` and `target` arguments when editing another declared owner or Harness Home. The returned form exposes current/inherited values, authored override, version, editability and a read-only reason.

Create one `SettingsFormModel(config, fieldSpecs, ctx.fiber.signal)` in plugin setup and pass it through the registration’s `store` share. Each field spec names a field and formats/parses its draft text; `settingsNumberField` and `settingsTextField` cover ordinary numeric and text fields. The component receives `useStore(selector)`, `actions`, and locale helpers. Register a page in `settings.section` with `{ id, label: { en, zh }, metadata: { icon }, order }`, an additive General preference in `settings.general.item` with a stable `id`, or an Entry detail in `settings.plugin` with `key: config.id`. Use the outlet’s `miniSlots.inject` scope when its owner is optional.

`SettingsForm` owns the presentation of save, restore and feedback; `ConfigField` receives the field text, overridden/invalid state and edit/reset callbacks. Neither component owns persistence. The model captures the accepted version on the first edit, retains invalid text and preserves staged input when the accepted mirror changes. Save starts from the baseline’s authored override and applies only staged fields, preserving other overrides and inherited fields. An empty ordinary field or a field reset removes that override on save. Only a successful save or restore clears the staged edits; a stale write reports the Host’s version conflict and keeps the draft. Leaving the form discards it.

The accepted `clientConfig` source remains the only owner of remote configuration. `save(config, version)` replaces the public editable subset and the Host validates the complete candidate while retaining private/read-only source fields; `restore(version)` removes the selected layer’s override. Immediate preferences use the same model actions from a feature-owned Menu. Do not hardcode defaults or create a second preference file, write queue or accepted-value store in the page.

## 3. Verify the existing workflow

Build and activate the [Task notes example](../examples/task-notes/README.md). Change its label, save, reload and confirm persistence. Reset the label and verify that the inherited value returns without creating an explicit override. Change language while a draft is open and verify that the draft stays mounted. Switch to another settings page, then return and check that the editor opens with the accepted configuration. Disable the Entry and confirm its contribution is withdrawn. Check narrow and desktop layouts. Use the view signal for view-specific requests; typed remote calls combine it with plugin lifetime.

## 中文要点

表单模型在第一次编辑时捕获版本，组件只显示受控字段和保存/恢复操作。外部镜像变化保留草稿；保存使用草稿基线版本，成功后才清空暂存内容，冲突保留输入。退出表单时丢弃草稿。

同一份 schema 负责 Host 校验、公开字段和客户端类型。在 setup 中创建 `clientConfig` 与一个 `SettingsFormModel`，通过注册项的 `store` 共享选择器和 actions；组件不持有配置服务。保存从原始覆盖层应用暂存字段，保留未编辑覆盖与继承关系；清空或重置字段会移除对应覆盖。设置页面不维护第二份已接受配置，也不复制默认值。

See [Settings](../../packages/settings/README.md), [Profiles](../profiles.md) and [React rules](../code-style/react.md).
