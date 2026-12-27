# 界面原语

[English](README.md) | 中文

从 `@catyugu/mini-harness/ui-primitives` 导入共享 React 控件。它们通过属性接收数据、翻译后的标签和操作，不查询 Cordis 服务、不注册贡献，也不持久化业务状态。实际插件应传入本地化标签，不要照搬示例中的字面值：

```tsx
import { Button, Menu } from '@catyugu/mini-harness/ui-primitives';
import { useState } from 'react';

export function Choices({ choose }: { choose(id: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <Menu
      open={open}
      label="Actions"
      onClose={() => setOpen(false)}
      autoFocus
      anchor={
        <Button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          Actions
        </Button>
      }
      items={[{ id: 'copy', label: 'Copy' }]}
      onSelect={choose}
    />
  );
}
```

## 选择控件

- 原生表单控件使用 `Input` 和 `Select`，两者共用尺寸和焦点样式。支持自定义选择框的浏览器也会将主题应用到选项弹层。
- `Button` 支持 `primary`、`ghost`、`outline` 和 `toolbar`。纯图标操作必须有翻译后的 `label`。保留原生焦点和表单语义。`IconSource` 接受符号名或内嵌 `path`，后者可附带 `viewBox`。操作用 `Icon`，文件实体用 `FileTypeIcon`。
- `Menu` 处理锚定展示、键盘导航和焦点归还。由调用方提供展开状态、选项和选择操作。`MenuSurface` 仅提供外观。受控的分组面板使用 `SegmentedControl`。
- `Modal` 使用原生对话框层。提供 `open`、`onClose` 和可选的 `data-modal-autofocus`。`headless` 可以替换内容而保留模态行为。`DisclosureRow` 仅在展开时挂载正文。
- 受控设置列表使用 `ChoiceField`。自定义触发按钮时，将 `useListbox()` 返回的 `menu` 展开到 `Menu` 上，将 `trigger` 展开到触发按钮上。
- `ConfigField` 和 `SettingsForm` 展示[界面运行时](../ui-runtime/README.zh.md)提供的受控值和命令。草稿和事务归注册项管理，不归字段管理。可用 `numberFieldProps` 展示数值范围和草稿值，是否提供重置按钮仍由调用方决定。

## 渲染内容

`MarkdownText` 将词元渲染为 React 元素，保持流式输出中已提交块的稳定性。原始 HTML 按文本显示。拒绝可执行链接和数据链接，省略远程图片，数学公式使用关闭信任选项的 KaTeX。功能包提供工作区链接行为和自有图片数据。`CodeBlock` 与 `DiffBlock` 保留空白，复制代码时不含行号栏。 使用 `useMarkdownLabels(t)` 提供本地化 Markdown 控件文字。`CodeBlock` 可通过 `limit: { lines, notice }` 限制显示行数；复制操作仍使用原文。 `overlaySurface` 与 `MenuSurface` 共用弹层外观；使用它的原生弹层仍自行控制位置、尺寸和排版。`MetaText` 用于弱化辅助文字的视觉层级，不设定 ARIA 角色。

使用[主题](../../ui-theme/README.zh.md)变量。局部尺寸留在功能包内，并检查键盘操作、长译文、减少动态效果设置和窄屏表现。
