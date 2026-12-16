# 会话

[English](README.md) | 中文

导入 `@catyugu/mini-harness/sessions` 并注入 `harnessSessions`。会话服务负责对话身份、标题、工作区、归属、来源、分支、上传和删除。[对话](../../conversation/conversation/README.zh.md)负责消息投递和 Run 投影。下面用已有会话 ID 追加属于分支的笔记：

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import '@catyugu/mini-harness/sessions';

export async function saveNote(ctx: Context, sessionId: string, text: string) {
  const records = ctx.harnessSessions.records<{ text: string }>(sessionId, {
    pluginId: 'notes',
    instanceId: 'notes',
  });
  return records.append({ text }, { kind: 'note', title: 'Saved note', source: ['data', 'text'] });
}
```

## 身份与存储

`create` 和 `createInitialized` 在发布前调用 `session/initialize`。无人处理的选项会导致失败。初始化键让重试保持幂等。自动标题不能覆盖手动标题。常驻提供者用 `scope(id)`，执行时用 `runScope(id)`。`workingDirectory(id)` 只对未绑定的对话使用启动目录；已绑定工作区缺失会报错。

`log(id)` 提供记录操作，不要另开写入器。`inspectLog` 和 `historyPosition` 提供只读访问。`pluginRecords` 跨分支查询一个命名空间，按键或前缀过滤后再限制数量。`entry` 按 ID 读取已提交的记录。`appendAt` 在分支前校验预期叶节点。参见[原生存储](../../../docs/session-log.zh.md)。

## 派生视图

使用 `@catyugu/mini-harness/sessions/projection` 的 `defineProjection`。按需选择物理顺序（`log`）、选中历史（`branch`）或历史与关联的运行记录（`branch-log`）。驱动负责跟踪祖先关系、游标和来源变化。`indexed(position, read)` 可以配合 `after` 只查询新增的命名空间记录。不要另建日志缓存。

## 生命周期

通过 `harnessSessions.registerResources({ busy, drain })` 注册资源，待资源收尾后才撤销注册。导出要求整棵树空闲。删除时先封闭这棵树，等待参与者完成，再将目录移除和清理日志一并提交。参与者失败时保留目录。日志故障会为相应会话发出 `session/log-fault`，提交的变化通过 `session/changed` 报告。

## 提供持久化

从 `@catyugu/mini-harness/sessions/persistence` 导入 `SessionPersistence` 和 `SessionWriter`。应用内由唯一提供者实现同步的 `harnessSessionPersistence` 契约。把替代包安装到 Profile，停止应用，在重启前一起修改两个条目。此例假定该包实现了契约并能读取目标数据，不会自动迁移存储。

```yaml
- id: session-fs
  disabled: true
- insert:
    - id: my-session-backend
      name: my-session-backend
```

替换目录表时必须包含清理日志。提交失败会阻止新工作和目录修改，直到重启并重新加载存储。已有工作仍能通过已打开的写入器收尾。默认提供者是[会话文件存储](../session-fs/README.zh.md)。

用 `withCatalog` 在最新目录表及清理日志上执行同步事务，只能在事务内提交。`reserve(ids)` 只有立即预留齐全部 ID 才返回 `SessionReservation`。仅该句柄可对这些 ID 调用 `createHistory`、`checkRemoval` 和 `remove`，覆盖发布或清理全过程，而不只是修改目录表。未预留的 ID 和释放后的操作都会被拒绝。`openWriter(session, validate)` 取得独占写租约、复核已发布会话的创建时间并校验历史后，才能修复尾部。关闭时释放租约。`readHistory` 只为完整前缀建立索引，不修改文件；`historyChanged` 用于使旧的读取索引失效。作用域清理全部成功后，才能移除对应的待清理记录。写入器忙属于冲突，不是日志损坏。
