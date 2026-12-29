# 工作台

[English](README.md) | 中文

使用 Node.js 22.19 或更新版本和配套 CLI。将工程复制到仓库外，执行 `pnpm install --config.package-import-method=clone-or-copy`、`pnpm run build` 和 `pnpm pack`，再[初始化未使用的 Web Profile](../README.zh.md)。**初始化会覆盖同名 Profile。**

```sh
mini-harness docs-example plugin add ./mini-harness-example-workbench-1.0.0.tgz
```

## 扩展默认布局

将 `~/.mini-harness/profiles/docs-example/cordis.patch.yml` 中初始的 `[]` 替换为：

```yaml
- insert:
    - id: browser-panel
      name: mini-harness-example-workbench/host
      config:
        replaceComposer: true
```

启动 `mini-harness docs-example`。[Host](src/host.ts)加载浏览器构建产物中的[面板](src/panel.tsx)。打开 **Example panel → Preview**，查看设置区，再把一条消息用作草稿。启用 `replaceComposer` 后，在[替代编辑器](src/composer.tsx)中输入文字。如果启用了文件上传，用共用工具栏添加文件。替换内容只负责正文编辑区。停用该条目，默认编辑器应恢复，草稿和附件均保留。

## 替换浏览器根视图

也可以使用以下独立的浏览器条目，它不依赖面板或面板的 Host：

```yaml
- insert:
    - id: workbench
      name: mini-harness-example-workbench/frontend/workbench
      runtime: browser
```

[工作台](src/web.tsx)展示历史并发送共享草稿。它的 `app.root` 优先级数值更小，因此优先显示。等看到 **Example workbench** 再停用默认布局；移除工作台前先恢复默认布局。

[Vite 配置](vite.config.mjs)将 `./frontend/browser` 和 `./frontend/workbench` 构建到 `dist/browser/`。各条目的生命周期互相独立。详见[添加界面组件](../../docs/cookbook/adding-a-ui-component.zh.md)。移除条目，运行 `mini-harness stop`，再执行 `mini-harness docs-example plugin remove mini-harness-example-workbench`。
