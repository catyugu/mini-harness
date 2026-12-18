# 平台能力

[English](README.md) | 中文

此目录不提供导入入口，各项独立契约均由自己的包持有。

- `@catyugu/mini-harness/path-containment`: 按字面判断路径包含关系，不隔离符号链接.
- `@catyugu/mini-harness/immutable-json`: 冻结拥有的 JSON 值.
- [file-io](file-io/README.zh.md): 原子替换单个文件、同步目录和读写 JSON。
- `@catyugu/mini-harness/file-lease`: 跨实例原生文件租约，释放句柄或进程退出后解锁.
- `@catyugu/mini-harness/local-secret`: 读写仅属主可访问的凭据.
- `@catyugu/mini-harness/content-digest`: 对字节计算 SHA-256，不决定摘要所标识的业务对象.
- `@catyugu/mini-harness/image-format`: 识别图像的媒体类型和字节签名.
- `@catyugu/mini-harness/operation-error`: 表示可向调用方展示的操作错误.
- `@catyugu/mini-harness/localized-text`: 描述可翻译的文本，不依赖渲染器.
- `@catyugu/mini-harness/abort-wait`: 取消等待而不取消操作本身.
- `@catyugu/mini-harness/yaml-edit`: 编辑 YAML 时不更改其他别名.

租约文件持久保留。`tryLease` 不等待；`acquireLease` 接受截止时间和取消信号；同步的 `withLease` 最多重试 40 毫秒。不要替换仍被持有的旁文件，也不要在等待网络时持有文档租约。

- [string-delta](string-delta/README.zh.md): 编码并还原两个字符串间的差异。

- [environment](environment/README.zh.md): Home 与工作目录身份.
- [module-resolution](module-resolution/README.zh.md): 从声明模块解析 ESM.
