# 界面运行时

[English](README.md) | 中文

从 `@catyugu/mini-harness/ui-runtime` 导入可观察数据源、配置编辑器、投影和共享资源。[Web 应用](../../app/web-app/README.zh.md)启动浏览器插件图，[传输](../../transport/README.zh.md)负责认证调用和重连。快照和视图属于功能插件。

## 配置和失效通知

`miniConfig.resolve(entryId)` 独立于浏览器条目列表和设置窗口，跟踪指定 Host 条目。移除所有者会发布缺失状态，编辑值只更新其来源。`clientConfig` 按共享模式校验，区分当前值、继承值和本层写入值。保存时携带已接受的版本。参见[设置](../../settings/README.zh.md)。

通过 `miniProjections` 注册投影。失效通知刷新对应域，重连刷新所有已注册的域。用 `createNotifier(ownerSignal, report?)` 建立独立订阅，所有者更新快照后再调用 `notify()`。

## 共享资源读取

每个所有者 Fiber 和授权上下文使用独立的 `createResourceProvider`。提供描述符、规范键和可取消的加载器。取得 `source(descriptor)` 和读取快照都不会启动工作。首次订阅才触发加载。显式命令使用 `acquire(descriptor, signal)`。并发持有者共享读取，`read()` 加入现有请求，`refresh()` 将其替换。

中止一个持有者不会取消其他读取。最后一个持有者释放时取消工作并重置快照。迟到的结果不能覆盖新的身份。卸载时等待清理。参见[文件预览](../../files/file-preview/README.zh.md)。
