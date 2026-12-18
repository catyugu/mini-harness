# 浏览器文件预览

[English](README.md) | 中文

[文件预览](../file-preview/README.zh.md)的 Host 条目提供配套前端 `@catyugu/mini-harness/client-file-preview/frontend/browser`。这个浏览器插件提供 `miniFilePreview` 服务。要打开预览，请调用该服务，无需自行创建标签页或对话框。

视图通过[布局](../../client/ui-layout/README.zh.md)管理标签页和对话框，通过[界面运行时](../../client/ui-runtime/README.zh.md)共享读取结果。文件树可用时，目录链接交给文件树打开。文件读取失败时，视图提示错误，不会改读其他文件。关闭最后一个视图会释放读取资源，关闭预览不会删除原文件。
