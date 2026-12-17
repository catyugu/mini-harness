# 模型审计

[English](README.md) | 中文

`@catyugu/mini-harness/model-audit` 记录可选的请求回放补丁与执行诊断信息，可从[会话日志](../../../docs/session-log.zh.md)重建已审计的请求。停用它不会关闭普通请求计量或上下文管理。回放按消息记录相对于原上下文的变化。为消息追加文件路径时复用已有图片数据。审计记录可能包含本地路径。
