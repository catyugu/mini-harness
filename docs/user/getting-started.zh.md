# 使用 mini-harness

[English](getting-started.md) | 中文

需要 Node.js 22.19 或更新版本和 npm。预发布版可能改变公开导入、配置和存储格式。请先读[安全模型](../../SECURITY.zh.md)：命令和插件使用你的操作系统权限运行。

## 启动与停止

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

打开当前实例输出的私人网址。每个实例有自己的凭据，停止时失效。多个实例可以共用同一个 Home（`~/.mini-harness` 或 `MINI_HARNESS_HOME`）；请勿分享网址或未经脱敏的 status 输出。请在 `PATH` 已包含所需工具的环境执行以下命令：

| 命令                                          | 效果                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| `mini-harness web`                            | 在前台运行并打开浏览器                                                         |
| `mini-harness web --no-open --port 3838`      | 在指定端口监听，不打开标签页                                                   |
| `mini-harness web --cwd ./project --detached` | 独立运行；指定未绑定对话的工作目录，不注册新工作区                             |
| `mini-harness status [instance-id]`           | 列出当前 Home 的实例 ID、Profile、PID、阶段和私人网址，也可只查一个实例        |
| `mini-harness stop [instance-id]`             | 停止指定实例。省略 ID 时，有一个就停止，没有则不操作，有多个则列出候选而不停止 |
| `mini-harness headless --help`                | 查看无需浏览器的单次提示用法                                                   |

运行两次 `mini-harness web --port 0`，两个实例会各选一个空闲端口。它们可以使用同一个 Profile，也能与 Headless 同时运行。指定的固定端口已占用时，只有新监听失败。同一会话只能有一个写入方；在别处继续前先关闭原写入方。控制实例时请使用相同的 `MINI_HARNESS_HOME`。核验失败时，检查 Home 所有权，等待启动或关停结束后重试，切勿删除活动实例的控制文件或租约。

关闭终端不会停止独立运行的实例。**升级前先用原版本命令停止所有实例**，新版无法控制旧进程。管理插件包、替换模板或卸载前，也请停止该 Home 的全部实例。更新时重复安装命令，卸载用 `npm uninstall -g @catyugu/mini-harness`。npm 不会移除 Home。若旧 Profile 由 npm 管理，请[将其依赖迁移到 pnpm](../profiles.zh.md)，不要替换 Profile 或用户补丁。用 `mini-harness web --dump-config` 只读查看 Profile；只有显式的 `--replace-profile` 会替换目录。

## 第一次对话

1. 在**设置 → 模型**中配置[提供方](../../packages/model/provider-pi/README.zh.md)，添加或获取模型并保存。凭据已配置不代表 API 请求已成功。在输入框下方选择已配置的模型。不使用凭据进行本地练习时，可试试[回显示例](../../examples/model-provider/README.zh.md)。
2. 在侧栏注册项目，或使用初始的 `default-workspace`。**移除工作区会永久删除其对话树，但不会删除项目目录。** 工作区文件和 Git 更改是两个独立的面板入口。
3. 发送第一条消息才会创建对话。拖放、粘贴、选择文件或使用 `/file` 后会立即开始[上传](../../packages/attachments/attachments/README.zh.md)。每个文件可以单独取消、重试或移除。每条消息没有文件数量和体积上限，上传完成后才能发送。使用 `@` 引用工作区的当前路径，不生成副本。

## 发送、停止与压缩

在常规设置里选择发送模式。引导会立即显示输入，在完整模型响应及工具批次结束后投递。中断会取消当前 Run，待清理后投递。排队会等到下一次 Run。切换对话或关闭浏览器不会取消服务端的工作。

输入框为空时，**停止**会取消当前任务。有文字或附件时，按钮变成**发送**。回车只发送，不会停止。停止 Agent Run 会取消前台工作和等待中的引导输入，并**暂停收件箱**。排队消息仍保留，用户发送新消息可恢复投递。独立子对话继续运行。停止手动 `/compact` 只取消此次压缩任务，**不会**暂停收件箱。[上下文管理](../../packages/context/context-management/README.zh.md)会保留原始历史。

**任务**显示后台工作，**子智能体**可打开子对话。[自动继续](../../packages/auto-continue/README.zh.md)默认仅在恢复时启用。自主循环可能产生模型费用，默认遇到单独一行 `[DONE]` 或追加 20 次后停止。重试前请核对被中断工具的实际结果。

## 提问、审批与权限

[提问](../../packages/questions/README.zh.md)允许自定义回答或跳过。模型等待时仍可以输入和发送；等待超时后依然可以回答。审批待处理时则会阻止新的输入和投递。请在输入框上方审查命令，作出决定或选择**停止**。过期或被拒绝的操作不会执行，草稿仍保留。

只读模式限制当前对话和后代对话可用的工具。盾牌单独控制审批：完全信任不会覆盖只读。**插件 → 终端**可设置解释器、限制、默认审批模式和超时。macOS 默认使用 `sh`，需要 Zsh 语法时请选 Zsh。访问失败时检查启动终端的文件夹权限。

## 管理历史和扩展

编辑已保存的用户消息会先停止当前 Run，再创建新分支。分叉会把历史复制到独立对话。重试已投递的失败消息时不会重复提交用户消息。导出前先停止活动任务。导出和永久删除都包含受管子孙对话。参见[会话](../../packages/session/sessions/README.zh.md)。

**设置 → 内置插件**列出内置项，并显示 Profile 选定的开关。**插件**管理可配置的内置项和外部条目。使用 `/skill:name` 调用审查过的[技能](../../packages/skills/skills/README.zh.md)。要了解已安装版本的插件 API，可让模型用 `documentation` 读取 `en/cookbook/adding-a-tool` 或 `zh/cookbook/adding-a-tool`。参见[配置](../configuration.zh.md)和 [Profile](../profiles.zh.md)。
