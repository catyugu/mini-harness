# 本地回声模型

[English](README.md) | 中文

使用 Node.js 22.19 或更新版本和配套 CLI。将工程复制到仓库外，执行 `npm install`、`npm run build` 和 `npm pack`，再[初始化未使用的 Web Profile](../README.zh.md)。**初始化会覆盖同名 Profile。**

```sh
mini-harness docs-example plugin add ./mini-harness-example-model-provider-1.0.0.tgz
```

将 `~/.mini-harness/profiles/docs-example/cordis.patch.yml` 中初始的 `[]` 替换为：

```yaml
- insert:
    - id: example-provider
      name: mini-harness-example-model-provider
```

启动 `mini-harness docs-example`，选择 **Example echo** 并发送 `Hello`。[适配器](src/echo.ts)返回 `Echo: Hello`，不访问网络、不需要凭据，也不做推理。停用[提供方](src/index.ts)后，`example/echo` 会从目录消失。构建后，根出口加载 `dist/index.js`。

## 在会话中替换哪一层？

在已有的[会话分组](../../docs/scoped-providers.zh.md)内，每次只尝试一个条目：

- 向分组的 `config` 添加 `{ id: echo-transport, name: mini-harness-example-model-provider/transport }`。[传输实现](src/transport.ts)只对 `example/echo` 返回 `Scoped model transport`，模型目录和普通 Run 仍在使用。
- 在分组上设置 `isolate: { harnessRunExecution: true }`，再向 `config` 添加 `{ id: echo-run, name: mini-harness-example-model-provider/run }`。[Run 实现](src/run.ts)接收输入、记录状态并返回 `Scoped echo: Hello`，完全不调用模型。

移除局部条目和隔离设置即可恢复继承。移除提供方条目，执行 `mini-harness stop`，然后执行 `mini-harness docs-example plugin remove mini-harness-example-model-provider`。流式契约见[添加模型提供方](../../docs/cookbook/adding-a-model-provider.zh.md)。
