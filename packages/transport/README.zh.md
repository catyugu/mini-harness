# 传输

[English](README.md) | 中文

Web 组合加载 `@catyugu/mini-harness/transport/runtime`。[Web 应用](../app/web-app/README.zh.md)负责监听与认证。按需注入 `harnessRoutes`、`harnessUpgrades` 或 `harnessChanges`，分别注册路由、升级处理或修订通知。Host 契约从 `@catyugu/mini-harness/transport` 导入。

## 只声明一次端点

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { endpoint, Type } from '@catyugu/mini-harness/transport/endpoint';

export const status = endpoint({
  method: 'GET',
  path: '/api/extensions/example/status',
  input: Type.Object({}),
  output: Type.Object({ ready: Type.Boolean() }),
});
export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  ctx.harnessRoutes.register(status, () => ({ ready: true }));
}
```

服务注入见[问候路由](../../examples/greeting-service/src/route.ts)。字面路径优先于命名参数，方法和路径组合不能重复。运行时合并解码后的路径参数与查询或 JSON 字段，校验输入、结果及每条流式数据。返回 JSON 或 `HttpReply`，预期内的失败使用 `HttpError`。仅文件、终端等自管传输格式的场景使用 `raw`。

调用方 Fiber 退出时停止受理、取消并等待已有处理过程，但不会让注销自身的处理函数等待自己。客户端断开或关机时注意请求信号。返回流的完成承诺，或单独管理持续更久的响应和套接字。套接字未关闭并不意味着已经返回的处理函数仍在注册表中。

## 浏览器边界

Web 应用的 `packages/app/web-app/src/browser/main.ts` 读取 `GET /api/bootstrap`，并把 `/api/changes` 分派给投影所有者。该包的 `public/index.html` 只提供 HTML 外壳。域修订号是进程内的失效通知，不能用来恢复业务数据。收到更改后重新获取所有者的快照。

把同一个端点描述交给 `@catyugu/mini-harness/transport/client` 的 `remoteCall` 或 `stream`。完整远程服务使用 `defineRemoteService` 和 `harnessRoutes.expose`。注入时检查契约，提供者令牌可在替换后拒绝旧调用，但不是认证凭据。连接中断后投影的提供者退出。参见[传输流程](../../docs/subsystems/transport.zh.md)。
