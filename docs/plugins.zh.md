# 插件组合与打包

[English](plugins.md) | 中文

插件是受信任的 Cordis 模块。通过 npm 包的 `exports` 发布编译后的 ESM。Profile 条目的 `name` 选择包、导出的子路径或编译后的文件。可以默认导出插件，也可以具名导出 `apply`、`inject` 和 `provide`。将验证过的 `@catyugu/mini-harness` 版本声明为对等依赖；预发布契约可能变化。启用代码前请读[安全说明](../SECURITY.zh.md)。

先看[创建插件](cookbook/creating-a-plugin.zh.md)。纯 Host 模块参考[问候服务](../examples/greeting-service/README.zh.md)，跨端插件参考[任务笔记](../examples/task-notes/README.zh.md)，浏览器贡献参考[工作台](../examples/workbench/README.zh.md)。YAML 组合包是由 [Profile](profiles.zh.md) 选择的导出资源，不是另一套插件 API。

## 浏览器入口

Host 激活使用 `./host`，浏览器激活使用 `./frontend/browser`。确有其他使用者时才导出共享根契约。浏览器专用 ESM 使用 `browser` 条件，例如 `"./frontend/browser": { "browser": "./dist/browser/browser.js" }`。Host 插件可以相对自己的模块指定配套浏览器入口：

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', 'example-package/frontend/browser');
}
```

独立浏览器插件无需 Host 包装。在补丁中直接选择：

```yaml
- insert:
    - id: workbench
      name: example-package/frontend/browser
      runtime: browser
```

## 构建与共享模块

在包目录执行 `tsc` 和 `vite build`。[任务笔记的预设](../examples/task-notes/vite.config.mjs)如下：

```ts
import { browserLibrary } from '@catyugu/mini-harness/build';

export default browserLibrary({ browser: './src/web.tsx' });
```

TypeScript 将 JavaScript 和声明输出到 `dist/`。Vite 只清空 `dist/browser/`，保留公开入口文件名，并生成私有分块、资源和 `manifest.json`。该清单不是激活地址。正常导入 CSS 和资源。预设将 `peerDependencies` 中的确切名称及其子路径外部化，打包私有依赖。使用 `jsx: "react-jsx"` 和兼容的 `react` 对等依赖；只有渲染器创建 React 根。

独立共享库应导出浏览器模块，使用方声明对等依赖，并在 Web 应用的 `libraries` 中列出公开模块名。选中的库缺失会导致启动失败。更改导入映射需要重启 Profile 并重新打开页面；普通插件开关不需要。组件样式跟随所属激活的生命周期。

## 配置和视图

Host 负责 `Config` 校验。分别标注公开和可编辑属性，私有字段留在 Host。浏览器初始化使用 `clientConfig` 或 `miniConfig.resolve(entryId)`，不从 `apply` 接收配置副本。版本化写入见[设置](../packages/settings/README.zh.md)。向其他插件声明的插槽提供视图时，在 `miniSlots.inject` 中调用 `miniSlots.register`。参见[界面插槽](../packages/client/ui-slots/README.zh.md)。

## 远程服务

在浏览器安全的模块内定义完整传输契约。只匹配服务名还不够；操作名、方法、路径和模式都必须相符。以下依次为共享契约、Host 提供者和独立浏览器使用者：

```ts
// shared.ts (ordinary browser-safe module)
import { defineRemoteService, endpoint, type Remote } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';

export const status = defineRemoteService('remote.example-package/status', {
  read: endpoint({
    method: 'GET',
    path: '/api/extensions/example/status',
    input: Type.Object({}),
    output: Type.Object({ ready: Type.Boolean() }),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.example-package/status': Remote.Client<typeof status>;
  }
}
```

```ts
// Host plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import { status } from './shared.js';

export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  routes.expose(status, { read: () => ({ ready: true }) });
}
```

```ts
// Independent Client plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import { status } from 'example-package/shared';

export const inject = { 'remote.example-package/status': status };
export async function apply(ctx: Context) {
  const result = await ctx['remote.example-package/status'].read({});
  // Consume result in the owning feature.
}
```

服务作为整体暴露。经认证的引导数据投影当前服务。服务消失时 Cordis 撤销依赖它的 Fiber。类型化调用同时服从调用方和提供方的取消信号，旧句柄不能调用替代者。提供者令牌不负责授权。纯契约模块可单独打包，不要求共享运行时身份。对照[共享示例](../examples/greeting-service/src/remote.ts)和[路由](../examples/greeting-service/src/route.ts)。

## 目录资源

参考[任务笔记清单](../examples/task-notes/package.json)导出 `./locale/en.json` 和 `./locale/zh.json`。以公开模块名作为 `meta` 的键。目录从条目子路径向上查找到包根，不需要激活插件。两种语言都要提供标题和描述。可选的 `./icon` 或带命名空间的图标必须解析到包内不超过 256 KiB 的 SVG、PNG、JPEG 或 WebP。检查浅色和深色背景。
