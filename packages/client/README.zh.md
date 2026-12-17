# 浏览器界面

[English](README.md) | 中文

浏览器插件决定视图的挂载位置和要订阅的数据。通用控件接收视图传入的文案与操作，不直接获取业务数据。

| 子包                                             | 职责                                                         |
| ------------------------------------------------ | ------------------------------------------------------------ |
| [ui-runtime](ui-runtime/README.zh.md)            | 提供可订阅的数据、配置镜像和共享资源读取。                   |
| [ui-slots](ui-slots/README.zh.md)                | 将插件贡献挂到对应插槽，所属实例结束时撤销。                 |
| [ui-layout](ui-layout/README.zh.md)              | 管理响应式框架、主页面、标签页和对话框。                     |
| [ui-primitives](ui-primitives/README.zh.md)      | 提供可复用的 React 控件。                                    |
| [client-locale](locale/README.zh.md)             | 选择界面语言，按功能查找对应词典。                           |
| [session-helper](session-helper/README.zh.md)    | 在消息底部提供复制、编辑和分叉操作。                         |
| [client-file-preview](file-preview/README.zh.md) | 显示工作区文件、附件和内存资源。                             |
| [workspace-links](workspace-links/README.zh.md)  | 解析 Markdown 中的工作区链接，使导航监听随渲染内容一起释放。 |
