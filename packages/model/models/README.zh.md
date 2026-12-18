# 模型目录

[English](README.md) | 中文

本包提供不依赖特定供应商的模型目录和输入框选择器。发现与传输使用[模型协议](../llm/README.zh.md)，[Pi](../provider-pi/README.zh.md) 是可选实现。

## 注册能力

注入 `harnessModels`。`ModelSource` 列出可发现的选项，并将选择解析为能力。它也能解析未列出的动态 ID，通过 `available()` 异步发现。按[添加模型提供方](../../../docs/cookbook/adding-a-model-provider.zh.md)所示同时注册来源与适配器。只有保留已选模型定义、单独替换传输时才使用 `registerOverride`。

可变来源通过 `models/source-changed` 发出通知，结构变化用 `catalog`，认证变化用 `auth`。运行时经 `models/catalog-changed` 传播目录变化。列举与解析返回的 `thinkingLevels` 必须有序、唯一且一致。新图像要求模型支持图像输入，历史图像可以转换成文本引用。

## 浏览器中的选择

`miniModels` 投影目录，请求是否准入由 Host 决定。未显式选择时，选择器优先显示目录中仍已配置的分支模型，其次是当前可见的[最近选择](../model-preference/README.zh.md)。两者均不可用时显示“选择模型”。预览不会改写草稿。Host 可以根据当前作用域的[选择策略](../model-selection/README.zh.md)使用不同的模型。

搜索不区分大小写，每个关键词都须在提供方或模型的名称、ID 中匹配。清空搜索会恢复提供方分组。模型与思考等级使用独立面板。扩展可向 `conversation.model.label`、`conversation.model.options` 和 `conversation.model.pane` 提供内容。
