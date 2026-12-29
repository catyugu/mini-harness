# 插件示例

[English](README.md) | 中文

每个目录都是独立的 pnpm 工程。任选一个复制到仓库外。发行包附带的是示例源码，不是预编译的插件。

- [问候服务](greeting-service/README.zh.md)：把服务接到路由和会话工具上。
- [模型提供方](model-provider/README.zh.md)：比较本地回声模型、传输覆盖和整个 Run 的替换。
- [任务笔记](task-notes/README.zh.md)：保存进展、公开设置、以两种语言展示记录。
- [工作台](workbench/README.zh.md)：添加面板、替换编辑器或接管浏览器根视图。

## 构建和安装

使用 Node.js 22.19 或更新版本。Host 拒绝发布与其他包或 pnpm 存储共享硬链接的浏览器文件。在副本中执行：

```sh
pnpm install --config.package-import-method=clone-or-copy
pnpm run build
pnpm pack
```

目标版本尚未发布时，将第一条命令替换为 `pnpm add -D --config.package-import-method=clone-or-copy /path/to/mini-harness.tgz`。这样会添加开发依赖，不会改写发布时的 `peerDependencies` 版本范围。请使用配套的 CLI。TypeScript 预设和浏览器使用的 Vite 预设都来自已安装的包。

请使用未占用的 Profile 名。**下列命令会替换整个同名 Profile 目录。** 初始化一次即可，为同一 Profile 添加其他插件时不要重复执行。

```sh
mini-harness docs-example --from-default-profile web --dump-config
```

按示例说明安装打包文件。模型提供方自带组合声明；其他未声明组合的示例，需要将所示 YAML 添加到 `~/.mini-harness/profiles/docs-example/cordis.patch.yml`，卸载前移除这些条目。执行 `mini-harness docs-example` 启动，卸载前先停止实例。

仓库中的 `pnpm run test:examples` 会构建、打包并安装这四个工程，验证它们作为额外的本地插件如何与已安装的发行版协作。[创建插件](../docs/cookbook/creating-a-plugin.zh.md)说明如何改造成自己的工程。
