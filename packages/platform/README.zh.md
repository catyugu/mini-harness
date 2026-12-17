# 平台基础功能

[English](README.md) | 中文

`@catyugu/mini-harness/platform` 公开 `Paths` 契约与 `harnessState.paths`。子路径提供操作系统和文件系统操作，不是激活入口，也不是中央插件 API。存储格式与策略由使用方决定。

## 选择子路径

- `platform/paths`：`getPaths` 解析 Home 和工作目录。`ensurePaths` 只创建 Home。`containsPath` 仅检查路径字面关系，不能隔离符号链接。
- `platform/json`：`readJson` 只在文件不存在时复制回退值。需校验解析结果。`writeAtomic` 和 `writeJson` 同步并重命名私有临时文件，不提供领域锁或跨文件事务。
- `platform/errors`：`DomainError` 携带操作错误码和适合客户端的消息，边界所有者负责转换成传输或界面表示。
- `platform/wait`：`waitFor` 取消调用方的等待，不会取消所有者的结算。
- `platform/modules`：解析 ESM 地址，调用 `contributeFrontend(ctx, platform, module)` 为当前激活实例注册前端，不直接导入前端。配置和模块解析都以对应 Loader 条目为准。
- `platform/config` 通过 `configurationFields` 公开字段模式。设置插件根据 `x-editable` 提取可编辑子集。
- `platform/yaml` 提供 `writableNode`，让凭据与 Profile 文档中的别名可以独立编辑。

`MINI_HARNESS_HOME` 可覆盖 `~/.mini-harness`。[工作区](../workspaces/README.zh.md)负责规范化身份，[会话](../session/sessions/README.zh.md)负责恢复，[文件访问](../files/file-access/README.zh.md)提供有根目录约束的视图。子进程由[进程服务](../system/process/README.zh.md)管理。

`platform/lease` 复用已有的 Koffi，在 Unix 上以 `flock`、在 Windows 上以 `LockFileEx` 锁定持久的私有旁文件。`tryLease` 不等待，释放句柄或进程退出时内核会解锁。`acquireLease` 异步等待，有时限且可以取消。`withLease` 仅用于短时同步修改，争用超过 40 毫秒即停止重试。不能替换使用中的旁文件，不能持有整份文档的租约等待网络，也不能根据文件是否存在判断所有权。
