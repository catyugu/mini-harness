# 工作区

[English](README.md) | 中文

导入 `@catyugu/mini-harness/workspaces` 并注入 `harnessWorkspaces`。注册时会对现有目录的绝对路径做规范化处理，重复注册复用原 ID。请使用返回的标识，不要自己对路径做哈希。

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import '@catyugu/mini-harness/workspaces';

export function registerProject(ctx: Context, absolutePath: string) {
  return ctx.harnessWorkspaces.register(absolutePath, 'My project');
}
```

## 目录表和作用域

`workspace` 条目把标签、顺序和根目录存在 Harness Home 下的 `storages/workspace.json`，而不是 Profile 设置中。空目录表会建立 `default-workspace`，保存顺序中的第一项是默认工作区。调用 `reorder` 时每个 ID 必须且只能出现一次。提交后发出 `workspaces/changed`。`workspace-web` 适配器提供路由和浏览器侧的 `miniWorkspaces` 投影。

用 `retain(id)` 保证同步发布期间工作区不会被移除，发布后立即释放句柄。用 `resolveRoot` 核实目录的物理身份。由 `workspace:<id>` 作用域选择提供者。`harnessWorkspaces.files` 校验会话归属并解析[文件访问](../../files/file-access/README.zh.md)服务。浏览器使用斜杠分隔的相对路径，以 `.` 表示根。仅做字符串规范化不能证明目标确实在根内。

## 移除

`remove` 先锁定工作区，再调用 `harnessWorkspaceSessionRemoval`。缺少该提供者时移除失败，目录表不变。[会话](../../session/sessions/README.zh.md)会等待任务收尾并永久删除对话树。工作区的作用域和目录项被移除，**项目文件仍留在磁盘上**。不要在 Profile 生命周期回调里发起移除。客户端断开只结束等待，已经受理的操作仍继续，关机时会等待它完成。

注册、重命名和排序在短期租约内重读最新目录表，其他进程在下次查询时可见。删除会话期间工作区仍处于预留状态，但不占目录表租约。不能向正在移除的工作区发布新会话。

从 `@catyugu/mini-harness/workspaces/shared` 导入纯路径契约。工作区文件调用方通过 `WorkspaceFileScope` 保留原工作区和可选会话。`WorkspaceFilePath` 将该作用域与相对路径组合，`workspaceFileInput` 从中生成带作用域的请求。
