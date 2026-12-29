# mini-harness

[English](README.md) | 中文

在浏览器或命令行运行本地智能体。一个 npm 包提供启动器和默认的 [Cordis](docs/cordis.zh.md) 插件，由 [Profile](docs/profiles.zh.md) 选择运行内容。公开预发布版的契约、配置和存储格式可能变化。

## 启动

使用 Node.js 22.19 或更新版本。通过 npm 安装宿主；管理 Profile 插件还需要 `PATH` 中能找到 pnpm。

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

打开输出的私人网址。在**设置 → 模型**中配置提供方。选择模型、注册工作区并发送消息。**设置 → 常规**可以在英语和简体中文之间切换，所有 Profile 共享偏好。用 `mini-harness status` 查看各实例的私人网址和 ID，用 `mini-harness stop <instance-id>` 只停止指定实例。参见[日常使用](docs/user/getting-started.zh.md)。

**这里没有沙箱。** 命令和受信任插件使用你的账户权限运行。处理敏感文件或凭据前请阅读[安全说明](SECURITY.zh.md)。

## 扩展已安装的应用

让模型使用 `documentation` 打开 `en/cookbook/adding-a-tool` 或 `zh/cookbook/adding-a-tool`。默认 Web 和 Headless Profile 都包含这个只读工具。它读取安装版本自带的指南、示例和导出声明，不读取你的工作区或当前插件状态。

- [文档索引](docs/README.zh.md) · [配置](docs/configuration.zh.md) · [架构](docs/architecture.zh.md)
- [创建插件](docs/cookbook/creating-a-plugin.zh.md) · [添加工具](docs/cookbook/adding-a-tool.zh.md) · [示例](examples/README.zh.md)

仓库贡献者请在检出目录阅读 `CONTRIBUTING.md` 和 `docs/AGENTS.md` 的对应语言版本。MIT 许可，见 `LICENSE` 和 `THIRD_PARTY_NOTICES.md`。
