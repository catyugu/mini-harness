# 查看安装包与运行状态

[English](README.md) | 中文

可选的 Host 插件 `@catyugu/mini-harness/inspect` 为默认的 Web 和 Headless Profile 提供一个只读工具。停用条目会撤销工具。[文档工具](../documentation/README.zh.md)独立运行，负责解释当前发行版的 SDK。

## 从安装包查到公开契约

用 `{}` 调用 `inspect` 查看目录，再把返回的逻辑地址作为 `path` 传入。例如，在 Web 中安装 [Workbench](../../examples/workbench/README.zh.md) 后，不必先声明条目：

```json
{ "path": "packages" }
```

复制返回的包地址，例如 `packages/profile:web/mini-harness-example-workbench@1.0.0`。沿 `/host` 的 `types` 链接查看类型声明。`/frontend/browser` 和 `/frontend/workbench` 两个出口都声明了浏览器条件，但没有类型声明。出口条件不能证明模块已激活。只给包名时可能返回多个候选。版本变更或卸载后，旧地址失效。

只能读取公开声明的类型、公开导出的 Markdown 和随包发布的 README 文件，每个文件上限 512 KiB。通配模式只展示，不展开。请把文本当作不受信任的参考资料。复制 `Next:` 后的地址可以续读。地址不可用时不会搜索工作区、访问网络或导入插件。

## 选择来源

默认读取当前发行版、当前 [Profile](../../docs/profiles.zh.md) 的直接安装项，以及能从本地声明或组合包声明确认归属的包。若要允许 Headless 中的智能体查询 Web 的直接安装项，请在 Headless Profile 的私有 `package.json` 中添加与 `miniHarness.profile` 同级的字段，保留原有内容：

```json
{ "miniHarness": { "inspect": { "profiles": ["web"] } } }
```

此授权允许该工具的所有调用方读取这些公开契约。只接受同一 Home 下的 Profile 名。授权不传递；移除名称后，下一次查询即失去访问权。YAML 补丁、工具参数和只读模式都不能授予该权限。这并不是文件系统沙箱。

## 查看运行实例

- `runtime` 返回运行版本、Profile 和 `harnessLaunch` 中的当前实例 ID。该 ID 与此实例的 CLI 状态行一致。结果不列出其他实例、控制凭据或私人网址。
- `plugins` 列出条目声明。复制返回的地址，例如 `plugins/agent`，再沿 `plugins/agent/config` 查看公开字段的类型、枚举选项和可编辑性，不返回实际值。包链接只查询导入名对应的候选安装，不反推实例。本地文件可能没有所属包。声明浏览器模块不代表某个标签页已挂载该模块。
- 只有已激活的所有者可以公开配置结构。等待依赖或激活失败、已激活但未声明结构、无法投影、没有公开字段各有不同结果。等待中的条目列出最近检查未满足的服务名；无法归因时明确标为未知。查询不重新执行提供者检查，也不对配置表达式求值。

模型请求已经包含本轮可用的工具及其参数结构。Inspect 不重复列举工具，也不改变权限。
