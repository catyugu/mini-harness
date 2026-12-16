# 界面布局

[English](README.md) | 中文

`profiles/web.patch.yml` 从 `@catyugu/mini-harness/ui-layout/frontend/browser` 挂载 `layout`。在浏览器代码中导入 `@catyugu/mini-harness/ui-layout`，不要在 Node 运行时加载。布局负责响应式框架，不负责选择对话。

| 服务          | 用途                                     |
| ------------- | ---------------------------------------- |
| `miniPages`   | 选择带键的 `main` 页面，省略键时返回对话 |
| `miniTabs`    | 注册类型和工作区面板入口，再打开标签页   |
| `miniDialogs` | 请求确认，取消或生命周期结束时返回假     |
| `miniLayout`  | 关闭导航抽屉                             |

## 添加标签页

注入 `miniTabs` 和 `miniSlots`，使用当前展示的工作区。在插件生命周期内持有类型句柄。页面和对话框示例见[工作台](../../../examples/workbench/src/panel.tsx)。

```tsx
const notes = ctx.miniTabs.register<{ text: string }>('example.notes', {
  persistence: {
    save: ({ text }) => text,
    restore: (data) => (typeof data === 'string' ? { text: data } : undefined),
  },
  title: () => 'Notes',
});
ctx.miniSlots.inject('panel.tab', () =>
  ctx.miniSlots.register({ name: 'panel.tab', key: 'example.notes' }, function Notes({ data }) {
    return <p>{(data as { text: string }).text}</p>;
  }),
);

// workspaceId comes from the workspace being displayed.
notes.open({ owner: workspaceId, key: 'notes', data: { text: 'Ready' } });
```

`panel.tab` 和可选的 `panel.tab.title` 用类型作为键。标题仅负责展示。面板操作提供 `iconUrl`。工作区、类型和键共同标识一个标签页，重复打开会选中原页。侧边栏操作使用 `sidebar.actions`，参见[插槽](../ui-slots/README.zh.md)。

## 恢复

`persistence.save` 存储 JSON 描述符而非视图数据。`restore` 在目标工作区校验描述符。提供生命周期 `signal` 的标签页必为临时页。关闭面板会保留标签页，关闭标签页会中止视图并删除描述符。类型缺失时跳过，待重新注册后再恢复；删除工作区时清理已存状态。

在桌面拖动分隔条，或聚焦后使用方向键。侧栏初始宽度为 340 个 CSS 像素，可在 280 至 380 之间调节。空间不足时面板会先收窄，再改为模态抽屉。移动端导航采用浮层，不显示调整手柄。
