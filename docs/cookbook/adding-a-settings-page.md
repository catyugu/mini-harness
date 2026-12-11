# Add plugin settings

Use one shared object schema for Host validation, public-field declaration and the Client type. Compose the view through Renderer and persist through the existing Profile owner.

## 1. Declare public configuration

The [Task notes shared schema](../examples/task-notes/shared.ts) wraps a TypeBox object with `publicConfigSchema` from `mini-harness/config-schema`. The Host passes that object to `defineConfig` from `mini-harness/configuration`; its optional refinement enforces semantic rules. The helper marks properties as public and editable. Annotate fields individually when only part of the Config is public or writable. Keep credentials private.

Host `apply(ctx, config)` receives the validated native value. An in-place Host update handler may read `ctx.fiber.effectiveConfig`. The Client obtains a mirror of public values by Entry identity, not by receiving another Config argument.

## 2. Bind the view

In Client setup call `clientConfig(ctx, ConfigSchema)` from `mini-harness/ui-runtime/config`. Use the explicit `entryId` and `target` arguments when editing another declared owner or Harness Home. The returned form exposes current/inherited values, authored override, version, editability and a read-only reason.

Bind an observable form with `miniSlots.bind(() => ({ hooks: { config }, save: config.save, restore: config.restore }), namespace)(View)`. The component receives `useConfig(selector)`, commands and translation helpers. Register a complete section in `settings.section` with `{ id, order, metadata: { title: { en, zh }, icon } }`; `order` and `icon` are optional. `miniSettings.open(id)` selects that registered section. Settings derives navigation and content from the same contributions. To add a control to General Settings, contribute to its owning group's item list, such as `settings.general.group.interaction.item`, with a stable `id`. An Entry detail form belongs to `plugins.row.config` with `key: config.id`.

Save supplies only editable public fields and the draft's captured version through `save(config, version)`. Its `Partial<T>` input permits omitting required public read-only fields; the submitted editable subset replaces the prior one, with omitted editable fields removed before applying Config defaults. The Host preserves private and read-only source fields; restore uses `restore(version)`. `ConfigurationForm` takes the initial snapshot and renders its fields from a local draft baseline. External mirror updates preserve unsaved inputs; stale submissions conflict rather than silently adopting a newer version. Only a successful save or restore resets the form to its accepted snapshot. A one-field immediate control captures the current version at its change event. The Host validates the full candidate while preserving private fields. Restore removes the selected layer's override. Do not hardcode defaults or create another preference file, update service or write queue in the page.

## 3. Verify the existing workflow

Build and activate the [Task notes example](../examples/task-notes/README.md). Change its label, reject a blank label, reload and confirm persistence. Change language while a draft is open and verify that the draft stays mounted. Disable the Entry and confirm its contribution is withdrawn. Check narrow and desktop layouts. Use the view signal for view-specific requests; typed remote calls combine it with plugin lifetime.

## 中文要点

表单在打开时捕获版本，外部镜像变化保留未提交输入；`save(config, version)` 与 `restore(version)` 必须使用草稿的基线版本。成功返回后才重置草稿，过期提交返回冲突。

同一份 schema 同时负责 Host 校验、公开字段及客户端类型。在 setup 中创建 `clientConfig`，通过 `miniSlots.bind` 注入只读选择器 hook 和命令；组件不持有配置服务。保存提交完整可编辑字段及版本，恢复继承移除当前写入层的覆盖。设置页面不维护第二份已接受配置、不新建偏好文件，也不复制默认值。

See [Settings](../../packages/client/settings/README.md), [Profiles](../profiles.md) and [React rules](../code-style/react.md).
