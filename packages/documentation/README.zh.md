# 文档

[English](README.md) | 中文

可选的 Host 插件 `@catyugu/mini-harness/documentation` 只注册一个只读工具 `documentation`。它介绍当前安装的发行版本，不报告正在运行的 Profile。两个默认 Profile 都通过 `profiles/base.patch.yml` 加载该插件。移除条目即可撤销工具，不会留下提示词或后台服务。

## 查阅契约

空参数调用会返回版本和语言选项。唯一的可选参数 `path` 是逻辑地址，不是文件路径。显式语言优先于已保存的偏好。两者都没有时，可选择英文或简体中文。复制返回的续读地址即可读取下一段。

```json
{ "path": "zh/cookbook/adding-a-tool" }
```

从[添加工具](../../docs/cookbook/adding-a-tool.zh.md)进入 `services/harnessTools` 和 `modules/tools/ToolPort`。公开导入路径由已安装的清单决定。仅供浏览器使用的模块不能在 Node 中运行时导入。文件缺失或失效时，工具会报错，不会搜索工作区、切换语言或安装软件包。

发布构建从声明所在的索引生成目录和反向链接。每次查询都会检查已安装清单与索引的文件版本，再决定是否复用解析结果。文档正文与声明片段每次读取时仍会校验内容。
