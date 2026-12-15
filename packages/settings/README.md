# Settings and configuration

The Profile service in [Cordis Include](../../vendor/cordis-include/README.md) is the sole owner of persisted configuration. This Host package exposes its editor through [typed configuration endpoints](../transport/src/shared/configuration.ts). The [composition endpoint](src/index.ts) applies Profile patch commands. The Client Settings plugin owns the dialog and slot declarations; public configuration delivery remains independent of that dialog.

## Configuration contract

A native `Config` schema declares public fields with `x-public: true` and editable fields with `x-editable: true`. [`publicConfigSchema`](../platform/src/config.ts) marks every property in an explicitly public object schema with both flags. Host validation and Client typing share the same schema. Private fields never enter the browser mirror.

`GET /api/settings/plugins/:id` accepts `target: profile | home` and returns distinct `config`, `inherited`, `override`, `version`, `editable` and optional `reason` fields. `config` is the current evaluated public value. `inherited` is the evaluated value with this target's override removed, or `null` when no valid inherited configuration exists. `override` contains only the target's authored public source fields. A higher patch or inactive owner makes the editor read-only. Reasons retain a stable `code` and optional diagnostic `detail`; the Renderer translates them on every language change.

`PUT` takes `version` and the complete editable public subset. Submit only editable fields, leaving required public read-only fields out of the command. Omitted editable fields are removed and Config defaults are then applied. Private and read-only source fields remain untouched. `DELETE` takes the same version and restores inheritance by removing the target override; it does not synthesize defaults. Both operations check the Entry version inside the Profile's Loader transaction. Validation, reconciliation and durable persistence share that transaction; activation or disk failures roll runtime state back. Concurrent changes to unrelated Entries do not invalidate each other's versions.

`PATCH /api/settings` accepts `{ patches }` for composition edits such as enablement. It is not an alternative field editing protocol.

## Client integration

Use `clientConfig(ctx, ConfigSchema, entryId?, target?)` from `@catyugu/mini-harness/ui-runtime` in plugin setup. The default identity is the current Client Entry; an explicit target uses the actual Host Entry ID. It returns a `ConfigForm` with `getSnapshot`, `subscribe`, `load`, `save` and `restore`. The runtime owns the read-only `miniConfig.resolve(entryId)` mirror. Saving refreshes that owner before publishing editor metadata, and retries stale reads against the newest mirrored version. Ordinary value changes update the mirror without remounting the Client graph.

Create a registration-owned `SettingsFormModel` over that accepted source and the plugin's field specifications. Pass the model through the registration's `store` option; views receive `useStore(selector)` and `actions`. The first staged edit captures its version baseline. Saving preserves untouched authored overrides, commits staged values or field resets, and reports a stale submission as a conflict. `SettingsForm` is controlled chrome: it renders save/restore feedback and calls discard on unmount. `ConfigField` renders controlled text or choices without owning persistence. External mirror updates do not overwrite staged fields. Views receive neither the form service nor Cordis context. The [Agent settings view](../agent/agent/src/browser/configuration.tsx) demonstrates the contract.

Settings pages contribute to the `settings.section` list with a stable `id`, localized `label`, optional `order` and optional icon metadata. Settings projects navigation from the selected slot entries and locale revision. The `settings.section.view` Factory renders the matching entry and supplies the surface's `close()` action. The dialog mounts its active page only. Switching pages or closing settings releases page resources and discards local unsaved edits. Locale changes retain the active page and its draft.

General preferences contribute to the General page's `settings.general.item` list. Per-Entry configuration views contribute to the keyed `settings.plugin` slot under the Entry ID. The Plugins catalog displays built-in configuration only for entries with a live matching `settings.plugin` contribution, plus all external entries. Settings sections are not configuration views. Settings → Built-in plugins shows the entire built-in inventory and owns its GUI enablement switches; the catalog only exposes external switches. Cordis owns registration lifetime, and the renderer isolates failed views.

## Language preference

The `locale` Host Entry has `preference?: 'en' | 'zh'`. Its schema selects `home`, so edits persist in Harness Home's `cordis.patch.yml` and apply across Profiles. An absent preference follows supported browser languages in order. It has no separate preference file. The [Locale Client](../client/locale/README.md) owns dictionaries and live language changes.

## 配置与设置

Profile 服务是配置文件的唯一写入者。Host 配置编辑接口返回当前生效值、继承值、当前写入目标的原始覆盖、版本和可编辑状态；客户端只镜像显式公开的字段。公开字段与可编辑字段分别由同一份 Config schema 声明，私有配置不进入浏览器。

保存完整的可编辑公共字段时必须带版本，只提交可编辑字段；公开只读字段无需提交。省略的可编辑字段会被移除，然后应用 Config 默认值。Profile 在 Loader 串行事务内比较版本、验证完整配置、更新运行时并原子写盘；失败会回滚运行时。其他条目的改动不会让本条目的版本过期。恢复继承会删除当前目标的覆盖，保留继承层原有的表达式，不会写入界面硬编码的默认值。

Client 在插件 setup 中创建 `clientConfig` 和所属设置模型，通过注册的 `store` 注入 `useStore(selector)` 与编辑、保存、恢复动作。模型拥有字段草稿和首次编辑时的版本，组件只接收受控数据。只读镜像不依赖设置窗口，普通配置修改也不会重建整个 Client 插件图。条目退出后，其配置来源与视图贡献随生命周期撤销。

`locale` 条目的语言偏好保存在 Harness Home 的 `cordis.patch.yml`，可选中文和英文；未设置时按浏览器语言顺序选择。设置页、插件标题和各功能视图使用自己的中英文字典。

## Verification

Existing [Profile tests](../../test/system/profiles.test.ts), [live settings tests](../../test/system/live-settings.test.ts), [lifecycle tests](../../test/plugins/lifecycle.test.ts) and [browser settings tests](../../test/browser/settings.spec.ts) cover persistence, conflicts, reconciliation, rollback and responsive settings views.
