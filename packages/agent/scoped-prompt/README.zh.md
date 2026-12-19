# scoped-prompt

[English](README.md) | 中文

在作用域内收集提示段落，注册 Fiber 结束即释放该段落。它是提示服务的实现，不是第二套注册表。同一顺序值的段落按 ID 的 UTF-16 码元顺序呈现，不随 Host 语言环境变化。

- Host：`@catyugu/mini-harness/scoped-prompt`。
