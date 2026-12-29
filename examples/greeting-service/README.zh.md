# 问候服务

[English](README.md) | 中文

本工程把一个 Cordis 服务接到 HTTP 路由和会话工具上。将目录复制到仓库外，准备 Node.js 22.19 或更新版本及配套 CLI。在副本中依次运行 `pnpm install --config.package-import-method=clone-or-copy`、`pnpm run build`、`pnpm pack`。若使用未发布的版本，请将第一条命令替换为[本地安装命令](../README.zh.md)。

## 启用路由

请使用未占用的 Profile 名。**初始化会覆盖同名 Profile 目录。**

```sh
mini-harness docs-example --from-default-profile web --dump-config
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

用下列序列替换初始的 `[]`，文件为 `~/.mini-harness/profiles/docs-example/cordis.patch.yml`：

```yaml
- insert:
    - id: greeting-service
      name: mini-harness-example-greeting-service
      config:
        prefix: Hello
    - id: greeting-route
      name: mini-harness-example-greeting-service/route
```

启动 `mini-harness docs-example`。通过认证后，请求 `GET /api/greeting/hello/Harness` 会返回 `{"greeting":"Hello, Harness"}`。停用[服务](src/index.ts)后，[路由](src/route.ts)消失；恢复服务会重新挂载消费者。浏览器客户端按[共享契约](src/remote.ts)从 `mini-harness-example-greeting-service/remote` 导入 `greetingRemote`。

## 在会话作用域中启用工具

[源码](src/tool.ts)位于 `src/tool.ts`，构建生成 `dist/tool.js`，通过 `./tool` 导出。把以下条目放进**已有会话分组的** `config` 中，不要放在 Profile 根层。插件依赖问候服务，且必须能找到当前作用域对应的会话。

```yaml
- id: scoped-tool
  name: mini-harness-example-greeting-service/tool
```

`scoped_greeting` 向所属会话问好。展示钩子显示“Greeting returned.”，不改变交给模型的结果。兄弟会话看不到该工具。要从路由查询它，请先[解析目标会话](../../docs/scoped-providers.zh.md)，再调用 `target.get('harnessTools')?.list(id)`。仅把该会话的 ID 传给根服务，仍然看不到 `scoped_greeting`。[添加工具](../../docs/cookbook/adding-a-tool.zh.md)介绍如何将它替换为不依赖会话的工具。

移除会话分组内的条目及两个 Profile 条目，运行 `mini-harness stop`，再执行 `mini-harness docs-example plugin remove mini-harness-example-greeting-service`。

在独立安装的副本中运行 `pnpm test`，使用真实注册表验证[会话工厂](test.ts)：它跳过其他会话 ID，能读取调用方覆盖的服务，卸载后旧绑定失效。插件会跳过子会话。同一测试文件还使用安装包提供的 `fixture` 和 `sendRun`，在会话中调用本地模拟模型。
