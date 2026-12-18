# 会话与工作区

[English](sessions.md) | 中文

[工作区](../../packages/workspaces/workspaces/README.zh.md)管理项目根目录。[会话](../../packages/session/sessions/README.zh.md)管理对话身份和历史。工作区可以不绑定，但已绑定的对话不能静默退回到其他根目录。

## 同一来源，不同视图

[会话日志](../session-log.zh.md)只有一个追加序列和一条选中分支。[对话](../../packages/conversation/conversation/README.zh.md)分别投影时间轴、模型上下文和收件箱。消息 ID 在投递或取消后仍保留。[标题插件](../../packages/conversation/conversation-title/README.zh.md)提出名称，会话服务保护手动标题。

浏览器为每个仍被持有的会话共享一个模型，管理重放、历史、实时状态、错误和修改保护。多个视图可以观察不同 ID。最后一个视图和命令释放引用后，浏览器同步结束，服务端工作不会被取消。

## 编辑与移除

[会话助手](../../packages/conversation/message-actions/README.zh.md)按预期叶节点提交编辑。独立分叉复制选中历史和最新带键状态，不复制执行记录。分叉直接复制[附件](../../packages/attachments/attachments/README.zh.md)引用，不访问原件存储。删除源对话不会使独立分叉失效。删除所有者会等待子孙对话收尾。存储提供者一次提交隐藏整棵树，随后回收其资源。
