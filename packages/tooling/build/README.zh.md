# 构建工具

[English](README.md) | 中文

这些工具在构建时使用，不是需要在 Profile 里启用的插件。请在待构建的包目录中运行相应工具链。

- 继承 `@catyugu/mini-harness/build/tsconfig.json` 中的 TypeScript 默认配置。
- 在 Vite 配置中，把浏览器入口映射传给 `@catyugu/mini-harness/build` 导出的 `browserLibrary`。它读取包声明的对等依赖，将这些导入保留为外部引用。参见 [Workbench](../../../examples/workbench/README.zh.md)。
- 组装多个工作区时，通过 `@catyugu/mini-harness/build/assembly` 解析已声明的出口，并改写编译生成的 JavaScript 和声明文件中的导入。缺少出口时组装失败。不要改写源模块。

安装后的目录布局见[插件打包](../../../docs/plugins.zh.md)。
