# 文件访问与预览

[English](README.md) | 中文

文件访问提供方决定如何访问路径。工具、文件树和预览各自调用它完成不同操作。工作区并不提供沙箱隔离。

| 子包                                                    | 职责                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| [file-access](file-access/README.zh.md)                 | 由当前作用域选中的提供方执行文件系统操作。                         |
| [files](files/README.zh.md)                             | 为智能体工具和浏览器文件树提供文件操作。                           |
| [file-upload](file-upload/README.zh.md)                 | 独立的流式传输、临时文件和回执。                                   |
| [file-preview](file-preview/README.zh.md)               | 提供只读预览和可独立替换的浏览器视图。                             |
| [client-file-preview](client-file-preview/README.zh.md) | 提供可替换的浏览器文件预览；目录链接交由可用的文件树打开。         |
| [files-web](files/README.zh.md)                         | 通过当前文件服务处理工作区目录树及检索请求，不直接打开或修改文件。 |
| [workspace-files](workspace-files/README.zh.md)         | 基于当前文件提供者实现工作区目录、搜索及编辑工具。                 |

附件存储、草稿和历史读取见[附件包组](../attachments/README.zh.md)。
