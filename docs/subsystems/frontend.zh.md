# 浏览器组合

[English](frontend.md) | 中文

[Web 应用](../../packages/app/web-app/README.zh.md)启动独立的浏览器 Cordis 插件图。引导数据选择模块，而不是视图实例。浏览器插件依赖浏览器服务和共享契约，打包内容中不应出现 Host 实现。

## 谁负责视图？

- [主题](../../packages/ui-theme/README.zh.md)提供变量，[原语](../../packages/client/ui-primitives/README.zh.md)渲染控件和内容。[插槽](../../packages/client/ui-slots/README.zh.md)选择贡献并注入有类型的选择器、命令和[本地化](../../packages/client/locale/README.zh.md)能力。组件不持有 Context。
- [布局](../../packages/client/ui-layout/README.zh.md)管理页面和工作区标签页。[工具展示](../../packages/tool-presentation/README.zh.md)分派工具记录。[设置](../../packages/settings/README.zh.md)承载配置视图，由 Profile 提交修改。
- [对话](../../packages/conversation/conversation/README.zh.md)管理选择和草稿。`miniSessions.acquire(id, signal)` 持有共享会话模型，不复制历史。选择变化只释放对应视图的引用。命令可以继续持有直到结束。

## 工作区视图

[文件工具](../../packages/files/files/README.zh.md)提供目录树和路径补全。[Git 差异](../../packages/git-diff/README.zh.md)读取更改。[文件预览](../../packages/files/file-preview/README.zh.md)选择标签页或对话框。恢复描述符留在布局，资源字节由其提供者持有。参见[添加界面组件](../cookbook/adding-a-ui-component.zh.md)。
