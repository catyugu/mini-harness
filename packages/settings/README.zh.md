# 设置与配置

[English](README.md) | 中文

[Profile](../../docs/profiles.zh.md) 是唯一的配置写入者。Host 提供编辑接口，浏览器对话框与其他插件使用相同的公开镜像。关闭对话框不会中断配置分发。

## 编辑单个条目

在 `Config` 中用 `x-public: true` 标记公开属性，用 `x-editable: true` 标记可编辑属性。`publicConfigSchema` 会给显式公开对象的所有属性同时设置这两个标记。不要在此放入密钥。

- `GET /api/settings/plugins/:id` 选择 `profile` 或 `home`。区分求值后的 `config`、去掉本层覆盖后的 `inherited`（可能为空）、本层写入的 `override`、`version`、`editable` 和可选的 `reason`。更高层覆盖或所有者未激活都可能阻止编辑。
- `PUT` 提交版本和完整可编辑字段集。省略的可编辑字段被移除，私有字段和只读字段保留。`DELETE` 按版本删除覆盖并恢复继承。两者都在同一事务内检查条目版本、协调运行时并持久化。激活或写盘失败会回滚运行时。
- `PATCH /api/settings` 修改组合，不编辑单个字段。

## 浏览器贡献

在初始化阶段使用 `@catyugu/mini-harness/ui-runtime` 的 `clientConfig`，若 Host 条目 ID 不同则显式传入。把 `SettingsFormModel` 交给注册项的 `store`。首次编辑记录版本，外部变化不会覆盖草稿，版本过期时保存会提示冲突。`SettingsForm` 在卸载时丢弃未提交的更改。参见[添加设置页](../../docs/cookbook/adding-a-settings-page.zh.md)。

独立页面使用 `settings.section` 和 `settings.section.view`，常规设置项使用 `settings.general.item`，插件表单使用按条目 ID 索引的 `settings.plugin`。只挂载当前页，切换语言时保留页面和草稿。`locale` 偏好保存在 Harness Home 的 `cordis.patch.yml`，所有 Profile 共享。参见[语言设置](../client/locale/README.zh.md)。
