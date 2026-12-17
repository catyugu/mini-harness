# 替换内置服务提供方

[English](replacing-a-provider.md) | 中文

在临时 Profile 中安装[回显示例](../../examples/model-provider/README.zh.md)，选择 **Example echo** 并发送 `Hello`。默认 Run 返回 `Echo: Hello`。现在仅替换该会话的 `services/harnessRunExecution`。

用真实会话 ID 建立[作用域分组](../scoped-providers.zh.md)。在同一次修改中写入 `isolate: { harnessRunExecution: true }`，并将该组的 `config` 设为 `[{ id: echo-run, name: mini-harness-example-model-provider/run }]`。[替代实现](../../examples/model-provider/src/run.ts)接收文本并直接写入回复，不调用模型。目标会话应返回 `Scoped echo: Hello`，同级会话仍返回原结果。

移除条目时同时撤销隔离，才能恢复继承。单独保留隔离会遮蔽父级服务。要全局替换，请在同一次 [Profile 编辑](../profiles.zh.md)中停用旧提供方并启用新提供方。缺少必需服务时，修改会被拒绝。
