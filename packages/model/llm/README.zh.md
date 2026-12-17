# 模型协议

[English](README.md) | 中文

`@catyugu/mini-harness/llm` 定义原生消息、请求快照、流事件和目录契约。它选择作用域中的提供方适配器，不选择会话或凭据。[Pi](../provider-pi/README.zh.md) 自行管理认证，[会话](../../session/sessions/README.zh.md)负责持久化历史。

用 `modelOptions(inputs)` 按顺序提取模型字段。后续显式字段优先，传入 `null` 可重置思考等级。字段无效时返回原因。

## 每个请求只解析一次

`ModelSource` 与 `LlmAdapter` 配对，同时提供发现和传输能力。若只要覆盖传输，注入 `harnessModels` 并提供纯同步判断函数。不要在 `accepts` 中递归调用聚合解析。

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter } from '@catyugu/mini-harness/llm';

export function registerTransport(
  ctx: Context,
  adapter: LlmAdapter & {
    accepts(model: import('@catyugu/mini-harness/llm').ModelChoice): boolean;
  },
) {
  ctx.harnessModels.registerOverride(adapter);
}
```

先选最近作用域，再选最高优先级。最优项并列时不可解析。`ModelBinding` 为 `countInputTokens` 和流式请求固定同一份能力与传输。撤销注册会阻止后续选择并取消依赖它的工作。提供方销毁前会等发现任务和迭代器清理完毕。适配器必须遵守请求信号。

## 原生协议

用 `validateNativeMessage` 校验单条消息，用 `validateRequestSnapshot` 或 `RequestMessages` 校验完整请求。工具调用 ID 必须唯一，并且恰好对应一份结果。不要修改收到的内容。依次发送文本、推理和调用，最后通过 `done` 事件传递完整消息、签名及不透明的续接数据。报告已知用量时，未缓存输入、缓存读取、缓存写入和输出要分开计算。

请求执行器在开始流式调用前触发 `onRequest`。记录器看到每个已结算的尝试，包括失败和取消。原样重试沿用同一版本，恢复请求开启新版本。发起调用前取消不会产生尝试。暂时性、永久性、上下文和图像错误应分别分类。每个版本、直接流式请求和计数请求都校验模型身份与显式 `thinkingLevels`。声明等级不代表远端一定支持。

`model-runtime` 条目只提供选择能力。详见[模型目录](../models/README.zh.md)和[添加提供方](../../../docs/cookbook/adding-a-model-provider.zh.md)。
