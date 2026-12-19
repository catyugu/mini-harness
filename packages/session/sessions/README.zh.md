# 会话

[English](README.md) | 中文

导入 `@catyugu/mini-harness/sessions` 并注入 `harnessSessions`。会话服务负责对话身份、标题、工作区、归属、来源、分支和删除。[对话](../../conversation/conversation/README.zh.md)负责消息投递和 Run 投影。下面用已有会话 ID 追加属于分支的笔记：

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

通过 `metadata(id)` 读取同一目录代次的会话记录、执行作用域和日志诊断。会话不存在时返回 `undefined`。`descendants(ids)` 从同一目录快照列出记录，不授予操作权限。

调度后台工作前用 `admissionScope(id)` 查询。会话不存在、正在删除或正在关闭时返回 `undefined`。存储故障仍会向外传播。查询不会预留写入句柄。

`create` 在发布前调用 `session/initialize`。无人处理的选项会导致失败。初始化键让重试保持幂等。自动标题不能覆盖手动标题。常驻提供者用 `scope(id)`，执行时用 `runScope(id)`。`workingDirectory(id)` 只对未绑定的对话使用启动目录；已绑定工作区缺失会报错。

`log(id)` 提供记录操作，不要另开写入器。`inspectLog` 只读访问已提交的记录。同一版本内，读取器的 `position` 与 `historyPosition(id)` 共用一个只读索引，提供叶节点、序号、祖先链和最后活动时间。不要跨版本复用。`pluginRecords` 跨分支查询一个命名空间，按键或前缀过滤后再限制数量。`entry` 按 ID 读取已提交的记录。`appendAt` 在分支前校验预期叶节点。参见[原生存储](../../../docs/session-log.zh.md)。

## 派生视图

使用 `@catyugu/mini-harness/session-log` 的 `defineProjection`。按需选择物理顺序（`log`）、选中历史（`branch`）或历史与关联的运行记录（`branch-log`）。分支成员关系由 HistoryIndex 提供；驱动负责跟踪归约器游标和来源变化。`indexed(position, read)` 可以配合 `after` 只查询新增的命名空间记录。不要另建日志缓存。

## 生命周期

通过 `harnessSessions.registerResources({ busy, drain })` 注册删除前的收尾工作。`export(ids)` 为整棵空闲的对话树返回校验过的只读日志和元数据。删除时先封闭这棵树，等待所有参与者收尾。收尾失败时整棵树仍然可见。撤销发布一经提交，后续清理即使失败也只需重试，不会恢复这棵树。日志故障会为相应会话发出 `session/log-fault`，提交的变化通过 `session/changed` 报告。

## 提供持久化

从 `@catyugu/mini-harness/session-store` 导入 `SessionPersistence`、`SessionReader` 和 `SessionWriter`。在应用内同步注册唯一的 `harnessSessionPersistence` 提供者。把替代包安装到 Profile，停止应用，在重启前一起修改两个条目。此例假定该包实现了契约并能读取目标数据，不会自动迁移存储。

```yaml
- id: session-fs
  disabled: true
- insert:
    - id: my-session-backend
      name: my-session-backend
```

用 `list()` 读取成员一致的快照，用 `stat(id)` 查询单个对话。提供者在 `create` 时分配不透明的代次标识；即便 ID 和创建时间完全相同，重建后也属于新一代。提交时复核所有者、工作区和分叉来源代次。提交 `rename` 时再次检查，不能覆盖手动标题。

用 `using` 管理句柄。每次 `open` 读取固定的历史前缀。只有在同一代内，`revision` 相等才可以复用投影。`openWriter(session, validate)` 核验代次并取得独占权，验证完整前缀后才能修复。争用属于冲突，不是日志损坏。

会话服务选定对话树并等待资源收尾。提供者在 `remove` 提交时复核代次和后代范围，让整组对话同时不可见，直到作用域清理和存储回收都完成才允许复用 ID。`recover` 继续被打断的清理。提交结果不确定时抛出 `SessionCommitError`：已有写入器可以收尾，新工作须等重启。默认实现见[会话文件存储](../session-fs/README.zh.md)。
