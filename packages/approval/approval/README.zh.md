# 审批

[English](README.md) | 中文

注入 `@catyugu/mini-harness/approval` 声明的 `harnessApprovals`。为等价操作提供带提供者命名空间的键、来源、标题和说明。`request(sessionId, request, context, execute)` 检查工具权限，获准后启动操作。资源清理仍由提供者负责。

## 决策与时限

标准模式在没有匹配的会话授权时询问。完全信任跳过提示，不绕过[工具权限](../../tools/tool-policy/README.zh.md)。模式和已记住的授权随会话分叉。受管子对话在自行选择模式前，继承最近有记录的祖先模式。

在**插件 → 终端**设置新对话的默认模式和超时时间（默认 30 秒）。服务端决定何时过期，输入框从 `remainingMs` 开始倒计时。等待期间暂停投递输入。停止会取消前台请求。拒绝或过期时不会执行操作，Run 收到拒绝结果后继续，不应重试。

停用审批会取消请求并移除控件，但不会停用[终端](../../terminal/terminal/README.zh.md)。重新启用后恢复保存的模式和授权。审批用于防止误操作，不是沙箱。
