# 文件工具

[English](README.md) | 中文

无论是否绑定工作区，`files` 条目都能提供工具。相对路径以工作区根目录为起点；未绑定时以应用启动目录为起点。也可使用绝对路径。具体文件系统行为由作用域内的[文件访问](../file-access/README.zh.md)提供者决定。

浏览器扩展可从 `@catyugu/mini-harness/files/client` 导入公开类型 `DirectoryProps`，为 `files.tree` 的工厂贡献声明类型，而无需加载渲染器。

| 工具         | 行为                                                                                |
| ------------ | ----------------------------------------------------------------------------------- |
| `read`       | 读取 UTF-8 文本，起始行从 1 开始                                                    |
| `read_image` | 读取支持的图片                                                                      |
| `write`      | 创建或替换 UTF-8 文本，按需创建父目录                                               |
| `edit`       | 按顺序精确替换；每个 `oldText` 在该步的中间文本里必须恰好出现一次，全部通过后才写入 |
| `ls`         | 列出目录项                                                                          |
| `find`       | 按通配模式找路径                                                                    |
| `grep`       | 在 UTF-8 文件中执行字面或 RE2 搜索                                                  |

只有两项写操作要求 `access: 'normal'`。搜索遵循 `.gitignore`，跳过链接，限制遍历和输出。成功修改后发出 `workspace/files-changed`。

## 浏览器界面

`files-web` 提供工作区目录树和搜索路由。浏览器服务 `miniFileTree.open(file)` 接收完整的 `WorkspaceFile`，打开目录时保留其会话。`ui-files` 提供目录树、`@` 补全和工具卡片。移除浏览器贡献不影响路由和工具。历史编辑卡片使用记录的参数，而不是当前文件内容。[文件预览](../file-preview/README.zh.md)和 [Git 差异](../../git-diff/README.zh.md)分别负责自己的标签页。

根入口不再提供共享契约：原先从 `@catyugu/mini-harness/files` 导入的端点契约和对应类型应改从 `@catyugu/mini-harness/files/shared` 导入。根入口只负责激活 `files-web` 的 Host 路由适配器。
