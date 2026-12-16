# 插件数据

[English](README.md) | 中文

从 `@catyugu/mini-harness/plugin-data` 导入契约。基础组合加载 `@catyugu/mini-harness/plugin-data/host`，提供 `harnessPluginData` 与 `harnessPluginSecrets`。Home 下的 `plugin-data/` 以持久作用域和条目 ID 区分所有者。停用条目保留数据，遗忘作用域会删除其数据。

私有名称以小写字母开头，可包含小写字母、数字和连字符，最长 64 个字符。每个秘密值的 UTF-8 编码不得超过 16 KiB。`harnessCredentials` 串行处理 `.credentials.yaml` 中按命名空间区分的记录变更。观察者只能看到已接受的写入。请使用服务，不要依赖私有文件格式。在 Windows 上应限制 Home 的访问权限；Unix 上凭据文件只允许所有者访问。
