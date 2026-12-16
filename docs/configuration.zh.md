# 配置索引

[English](configuration.md) | 中文

Harness Home 默认为 `~/.mini-harness`。启动命令行前设置 `MINI_HARNESS_HOME` 可以隔离配置、凭据、工作区注册和历史。不要把其中所有文件都当作 Profile 补丁。

| 事项         | 所有者与存储                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动和组合   | [Profile](profiles.zh.md)：清单策略、组合包和 `cordis.patch.yml` 各层                                                                        |
| 可编辑字段   | [设置](../packages/settings/README.zh.md)：带版本的 Profile 或 Home 事务                                                                     |
| 语言         | [语言设置](../packages/client/locale/README.zh.md)：Home 补丁中的 `preference: en` 或 `preference: zh`，未设置时跟随浏览器                   |
| 模型连接     | [Pi](../packages/model/provider-pi/README.zh.md)：提供方设置在补丁层，密钥在 `.credentials.yaml`                                             |
| 工作区目录表 | [工作区](../packages/workspaces/README.zh.md)：`storages/workspace.json`                                                                     |
| 对话数据     | [会话](session-log.zh.md)：目录表、日志和原始上传                                                                                            |
| 工具权限     | [工具策略](../packages/conversation/tool-policy/README.zh.md)与[审批](../packages/system/terminal/approval/README.zh.md)：相互独立的对话状态 |

## 保存时发生什么？

条目的原生模式提供默认值，区分公开与可编辑字段。编辑器分别显示求值结果、继承值和本层覆盖。保存时核对条目版本，再校验、协调并持久化更改。优先级更高的覆盖或版本过期可能阻止写入。恢复会移除当前目标的覆盖，不会把界面默认值写死到下层。

参见[日常使用](user/getting-started.zh.md)、[作用域提供者](scoped-providers.zh.md)或[创建设置页](cookbook/adding-a-settings-page.zh.md)。不要在公开模式中放入凭据。
