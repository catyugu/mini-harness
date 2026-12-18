# 文件预览

[English](README.md) | 中文

Web 条目 `file-preview` 启用只读预览与下载。浏览器插件从 `@catyugu/mini-harness/file-preview/client` 导入 `FilePreviewPort` 类型，并注入 `miniFilePreview`。`target(resource, owner?)` 描述 `open(resource, owner?)` 将在哪里展示资源：

```ts
ctx.miniFilePreview.open({ kind: 'workspace', workspaceId, path: 'README.md' });
```

- `workspace` 使用工作区 ID 和相对路径，由[工作区](../../workspaces/workspaces/README.zh.md)选择文件访问服务。再次打开相同的规范路径会选中已有标签页。 有会话作用域时，导航、读取和下载使用同一会话，标签也不会以无会话作用域恢复。
- `remote` 使用资源所有者提供的已授权下载路径和文件元数据。媒体在查看器中打开，其他附件使用标签页或对话框。关闭预览不会删除[附件服务](../../attachments/attachments/README.zh.md)保存的数据。
- `memory` 使用调用方持有的数据、稳定键和中止信号。中止时关闭标签页或对话框。不同调用方生命周期之间不共享数据。

浏览器实现在 `@catyugu/mini-harness/client-file-preview/frontend/browser` 独立发布，只有 Web 条目才会挂载。目录链接可调用文件树；禁用或替换任一提供方，不会同时替换另一方。

## 读取与导航

文本预览会标明截断。Markdown 可切换经过净化的渲染结果和源码。复制与下载按需读取原文件，工作区文件上限为 16 MiB。不支持的二进制内容可下载。相对链接以来源文件为基准，`/` 从工作区根目录开始。附件和内存资源没有相对路径基准。只有片段的链接会显示提示，跨文件链接忽略片段。

各视图共享读取。关闭视图时释放媒体地址和订阅，最后一个使用者退出时取消读取。工作区文件在失效通知、标签激活、窗口聚焦或手动刷新时更新。同一时刻只会打开一个预览对话框，切换工作区时关闭。
