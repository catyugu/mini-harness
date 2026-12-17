# 添加界面组件

[English](adding-a-ui-component.md) | 中文

从[工作台](../../examples/workbench/README.zh.md)开始。[面板](../../examples/workbench/src/panel.tsx)提供页面、对话框、设置区和消息操作。[输入框](../../examples/workbench/src/composer.tsx)只替换编辑器，不替换对话状态。

## 确定归属

页面、对话框和标签页归[布局](../../packages/client/ui-layout/README.zh.md)，消息操作和草稿归[对话](../../packages/conversation/conversation/README.zh.md)，已声明的扩展位置由[插槽](../../packages/client/ui-slots/README.zh.md)管理。控件从 `@catyugu/mini-harness/ui-primitives` 导入。在初始化时注册可观察数据源、回调和语言。用 `miniSlots.inject` 等待可选插槽，用视图信号释放当前视图的工作。

## 发布浏览器入口

使用 TypeScript 编译 Host，通过 [Vite 预设](../../examples/workbench/vite.config.mjs)打包浏览器代码与 CSS。将 `./host` 指向 `./dist/host.js`，在 `browser` 条件下将 `./frontend/browser` 指向 `./dist/browser/browser.js`。Host 校验 `replaceComposer`，再通过 `contributeFrontend` 注册已构建的模块。不要在浏览器中导入 Host 代码。

## 验证卸载

打开 **Example panel → Preview**，再将一条助手消息用作草稿。开启 `replaceComposer`，确认优先级数值较小的替代 `conversation.editor` 被选中。只替换正文编辑区，不接管共用表单和控件。切换对话、添加文件、停用条目，确认原编辑器恢复且保留草稿和附件。检查键盘焦点、滚动和窄屏布局；重新启用不能产生重复的控件或监听器。

## 找到工厂的局部插槽

用 Document 打开 `factories/files.tree`；声明会列出作用域、`DirectoryProps` 和 `accessory` 收到的数据。按需打开 `modules/files/frontend/browser/DirectoryProps`。子插槽只属于这次工厂调用；不要向同名的全局插槽注册。
