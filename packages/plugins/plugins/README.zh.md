# 插件管理器

[English](README.md) | 中文

可选的 Web 条目 `plugins` 加载 `@catyugu/mini-harness/plugins/ui-plugins`，展示激活错误、依赖、配置视图及可用的本地包。设置 `disabled: true` 可移除页面和端点，不影响 Loader 或 Web 服务器。

## 控件显示位置

插件页列出外部条目及拥有有效 `settings.plugin` 键控视图的内置条目。`settings.section` 贡献只出现在设置页。“设置 → 内置插件”列出所有已声明的内置条目，只有 `toggles` 选中的条目显示开关。插件页上的所有外部条目都显示开关。开关显示 Profile 已确认的状态。关闭页面不会取消已发出的切换请求。隐藏开关不等于解除 Profile 要求。

管理器读取 Fiber 状态和公开 Schema，无需激活插件即可从导出的词典和图标取得元数据。通过[设置](../../settings/README.zh.md)贡献控件，通过 [Profile](../../../docs/profiles.zh.md)编辑作用域，在对应的 npm 工程中安装包。配置修改都由 Profile 所有者提交。
