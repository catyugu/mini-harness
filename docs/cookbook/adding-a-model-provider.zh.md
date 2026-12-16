# 添加模型提供方

[English](adding-a-model-provider.md) | 中文

[本地回声工程](../../examples/model-provider/README.zh.md)把模型发现与流式适配器组合起来。它不需要凭据或网络连接，验证的是注册流程，不是推理或工具调用。

## 发布模型

实现来自 `@catyugu/mini-harness/llm` 的 `ModelSource`。列出 `example/echo`，解析为仅支持文本的模型。需要异步发现时使用 `available`。发现和解析应给出一致的有效 `thinkingLevels`，按枚举顺序排列并去重。凭据、连接设置和 SDK 映射都由提供方内部管理。

## 流式返回完整响应

[适配器](../../examples/model-provider/src/echo.ts)实现 `LlmAdapter`。先发送 `text-delta`，再用 `done` 携带完整的助手消息，而不只是最后一块。将取消信号传给网络 I/O，保留继续请求所需的供应商签名，显式转换推理和工具调用，取消后停止发送。详见[模型契约](../../packages/model/llm/README.zh.md)。

## 注册和验证

注入 `harnessModels`。注册归调用方 Fiber 所有：

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter, ModelSource } from '@catyugu/mini-harness/llm';

export function registerProvider(ctx: Context, source: ModelSource, adapter: LlmAdapter) {
  ctx.harnessModels.register(source, adapter);
}
```

激活后选择 **Example echo**，发送 `Hello`，应得到 `Echo: Hello`。另外验证失败与取消。注销函数会阻止后续选择，销毁提供方 Fiber 还会取消其流。若只替换传输，可沿用原目录，将覆盖限制在相应的[作用域](../scoped-providers.zh.md)内，无需实现 Pi 设置界面或替换 Run。
