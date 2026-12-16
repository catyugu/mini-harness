# 界面主题

[English](README.md) | 中文

Web 组合以 `theme` 启用 `@catyugu/mini-harness/ui-theme/host`。在常规设置中选择 `system`（默认）、`light` 或 `dark`，也可以在 [Profile](../../docs/profiles.zh.md) 的 `cordis.patch.yml` 中覆盖条目：

```yaml
- id: theme
  config:
    appearance: dark
```

Host 提供初始配色。浏览器通过条目镜像跟踪已接受的更改，在文档根元素设置 `data-theme`。`settings.general.item` 是可选贡献。卸载主题时会撤销订阅、属性和样式表；仅卸载设置不会禁用主题。

## 设置视图样式

使用 `style.css` 的语义变量，不要复制色板或另起别名。`foundation.css` 提供原生样式重置和滚动条默认值。局部布局和装饰放在功能自己的 CSS Modules 中。没有指定层的规则会覆盖共享层。参见[界面原语](../client/ui-primitives/README.zh.md)。

正文用 `--font-body`，控件用 `--font-ui`，次要信息用 `--font-meta` 和 `--font-caption`，代码用 `--font-code` 搭配 `--font-mono`。在目标浏览器检查实际安装的中文回退字体和强制配色。文本、图标和控件的尺寸彼此独立。
