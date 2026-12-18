# 后台工作

[English](README.md) | 中文

可选条目 `background` 接受带 `background` 标签的工具。`start_background` 在持久化准入后返回工作 ID。`background_control` 可以在调用方对话内列举、检查、读取、等待或取消工作。

[工具服务](../../tools/tools/README.zh.md)校验参数，将执行绑定到提供方 Fiber。[任务服务](../../tasks/README.zh.md)负责等待和取消。前台 Run 结束不取消独立工作。删除会话或销毁插件会取消受影响的工作并等待其结束。

## 输出与通知

各通道输出有容量上限，使用 UTF-8 字节游标读取。先提交输出，再保存终态摘要和精简的 `details`。列表只需读取摘要。`report` 发送时间线事件，不生成排队消息。终态事件用工作 ID 去重，已完成的等待会确认该事件。重启会把未完成工作标记为中断，并补发遗漏的通知。

`background/changed` 通知准入、进度、输出和结算变化。`background-web` 提供操作和投影修订，`ui-background` 在页头展示名称、参数、进度、结果和取消控件。展开行可查看完整输入与增量输出，包括失败或取消摘要。

`background-web` 在 Host 加载路由适配器 `@catyugu/mini-harness/background-http`。通过 `@catyugu/mini-harness/background/shared` 可导入契约而不挂载路由。
