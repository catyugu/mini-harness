# 添加工具

[English](adding-a-tool.md) | 中文

把[问候服务](../../examples/greeting-service/README.zh.md)复制到仓库外。工程已经配置了 TypeScript 和 `./tool` 出口。用下面的模块替换 `src/tool.ts`。这个简化版工具不依赖问候服务，也不需要挂在会话分组下。

## 注册工具

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ToolDefinition } from '@catyugu/mini-harness/tools';

export const inject = ['harnessTools'];

const hello: ToolDefinition<{ name: string }> = {
  name: 'hello',
  access: 'always',
  description: 'Return a greeting for a name.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', minLength: 1 } },
    required: ['name'],
    additionalProperties: false,
  },
  isConcurrencySafe: () => true,
  async execute({ name }, { signal }) {
    signal.throwIfAborted();
    return { state: 'finished', content: [{ type: 'text', text: 'Hello, ' + name }] };
  },
};

export function apply(ctx: Context) {
  ctx.harnessTools.register(hello);
}
```

`ToolDefinition` 描述 TypeScript 参数，执行器会在调用前按 JSON Schema 校验。使用 TypeBox 时，`defineTool` 可以推导参数类型。返回原生文本或图像块和终态，不要返回模型供应商的响应对象。

## 构建、启用和调用

使用 Node.js 22.19 或更新版本、配套的 CLI 和未使用过的 Profile 名。**初始化命令会覆盖同名 Profile 目录。** 若使用未发布的版本，请将第一条命令替换为 `pnpm add -D --config.package-import-method=clone-or-copy /path/to/mini-harness.tgz`。在副本中运行：

```sh
pnpm install --config.package-import-method=clone-or-copy
pnpm run build
pnpm pack
mini-harness docs-example --from-default-profile web --dump-config
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

用下列序列替换初始的 `[]`，文件为 `~/.mini-harness/profiles/docs-example/cordis.patch.yml`：

```yaml
- insert:
    - id: hello
      name: mini-harness-example-greeting-service/tool
```

启动 `mini-harness docs-example`。配置支持工具调用的模型，请它以 `{"name":"Ada"}` 为参数调用 `hello`。结果应为 `Hello, Ada`。删除条目，下一轮模型请求就不应再提供这个工具。运行 `mini-harness stop` 停止实例，再执行 `mini-harness docs-example plugin remove mini-harness-example-greeting-service` 卸载包。

## 遵守生命周期约束

仅当两种权限模式都安全时才用 `access: 'always'`。写操作需要 `access: 'normal'`。异步准备结束后，先调用 `context.assertAllowed()` 再产生副作用。将 `context.signal` 传给可取消的 I/O。移除工具会拒绝后续调用并请求取消在途操作，但不会回滚已完成的操作。只有彼此独立的调用才应允许并发。

按会话提供工具时使用 `ToolFactory`。注册插件自身必需的服务仍从注入的上下文获取；只有调用方覆盖和可选服务才用工厂的 `get`。例如，用 `ctx.harnessSessions.get(id)?.ownerId !== null` 跳过子会话。用 `get` 查询可选的 `harnessApprovals`；需要审批的操作在服务缺失时应拒绝执行，而不是跳过审批。参见[会话工厂](../../examples/greeting-service/src/tool.ts)及其[独立测试](../../examples/greeting-service/test.ts)。

在 `documentation` 中打开 `services/harnessTools`，再沿 `modules/tools/ToolPort` 查看注册与选择契约。继续查看 `ToolFactory` 或 `ToolDefinition`；后者链接到参数的 `ToolSchema` 与执行时的 `ToolContext`。
