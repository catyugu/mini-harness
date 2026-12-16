# 文件访问与预览

[English](README.md) | 中文

文件访问提供方决定如何访问路径。工具、文件树和预览各自调用它完成不同操作。工作区并不提供沙箱隔离。

| 子包                                      | 职责                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------- |
| [file-access](file-access/README.zh.md)   | 由当前作用域选中的提供方执行文件系统操作。                                              |
| [files](files/README.zh.md)               | 为智能体工具和浏览器文件树提供文件操作。                                                |
| [attachments](attachments/README.zh.md)   | 统一存储原件，管理访问权限和生命周期。                                                  |
| [file-upload](file-upload/README.zh.md)   | 草稿文件传输、回执与展示。                                                              |
| [file-preview](file-preview/README.zh.md) | 定义预览资源并提供只读内容，交给[浏览器视图](../client/file-preview/README.zh.md)显示。 |
