# 工具展示

[English](README.md) | 中文

`tool-presentation/host` 通过 `conversation/tool-display` 投影实时和已保存的事实，并挂载配套浏览器模块。停用只移除卡片，不影响执行事实、模型结果或持久化数据。重新启用时根据原 Run 和调用标识重建卡片。每个实例由实际的 Profile 条目持有。

通用视图注册到 `conversation.record`，并拥有按键选择的 `conversation.tool-view` 插槽。专用插件向该插槽贡献视图。所有者退出时释放子视图。没有专用视图时，渲染器使用 `ToolCard`。

像[任务笔记](../../examples/task-notes/src/web.tsx)那样，从 `@catyugu/mini-harness/tool-presentation/frontend/browser` 导入 `ToolCard`、`ToolOutput`、`toolView` 和 `ToolView`。卡片只管理本地展开状态，功能插件管理操作、订阅、翻译和专用输出。记录提供文本和图像，最终内容到达前显示流式文本。对话负责排序与外围布局。
