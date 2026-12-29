# Profile

[English](profiles.md) | 中文

Profile 是 `$MINI_HARNESS_HOME/profiles/<name>/` 中的独立 pnpm 工程（默认 Home 为 `~/.mini-harness`）。`package.json` 声明依赖和组合顺序；`cordis.patch.yml` 保存用户补丁。插件直接导入当前宿主的公开导出，不需要再安装或链接一份宿主；其他导入沿用 Node 原生解析。宿主导出路径请用 `import.meta.resolve` 查询：Node 22.19 的 `require.resolve` 不经过加载钩子。

## 选择与检查

必须指定名称。首次启动 `web` 或 `headless` 会建立对应模板和空补丁。普通帮助与配置输出不会初始化 Profile。先写启动器选项，再写插件选项，也可用 `--` 显式分隔。帮助命令可导入受信任模块以读取命令行声明；输出配置不会挂载模块或应用模式默认值。

| 命令                                                           | 效果                                       |
| -------------------------------------------------------------- | ------------------------------------------ |
| `mini-harness web --dump-config`                               | 查看组合后的声明                           |
| `mini-harness web --dump-default-config`                       | 仅查看组合包                               |
| `mini-harness --dump-config-schema`                            | 输出补丁列表模式                           |
| `mini-harness rescue --from-default-profile web --dump-config` | 用 Web 模板**替换**指定 Profile 并输出结果 |
| `mini-harness rescue --patch ./extra.yml --no-open`            | 仅此次启动增加一个临时层                   |

**试验请使用未占用的名称。** 即使同时要求输出配置，`--from-default-profile` 也会替换所选目录，包括补丁和已安装的依赖。目录外的共享凭据及领域数据不变。多个实例可以共用 Profile 和 Home。替换模板或管理插件包前，先停止该 Home 下的所有实例。只读检查不要求停机。

## 必需项和开关

随包提供的 `profiles/defaults/web.yml` 与 `profiles/defaults/headless.yml` 均先选取 `profiles/base.patch.yml`，再添加各自的补丁。自定义清单可以选用更小的策略：

```json
{
  "name": "my-profile",
  "private": true,
  "type": "module",
  "miniHarness": {
    "profile": {
      "bundles": [
        "@catyugu/mini-harness/profiles/base.patch.yml",
        "@catyugu/mini-harness/profiles/web.patch.yml"
      ],
      "requires": {
        "services": ["harnessWeb"],
        "entries": []
      },
      "toggles": ["subagents"]
    }
  }
}
```

- `bundles` 按顺序列出补丁资源的导出地址。条目从声明它的组合包解析。覆盖层中的裸模块名使用所选 Profile 环境，相对路径以声明文件为基准。解析失败时不换环境重试。
- `requires.services` 要求根上下文具备相应能力，不限定具体提供者。`requires.entries` 要求承担非服务行为的指定 Host 条目已激活。替换必需提供者时应在同一事务内禁用原提供者并启用兼容实现。缺少必需项会拒绝启动或候选修改。
- `toggles` 选择设置中显示开关的内置条目 ID。它不授予修改权限，也不代表服务可选。省略列表时隐藏所有内置插件开关。插件页始终显示每个外部条目的开关。YAML 和界面修改使用同一校验。更改清单需要重启。

## 补丁组合

后面的层优先：先组合包，再 Profile 补丁、Home 补丁，最后按参数顺序应用多次 `--patch` 指定的文件。每个文档都是列表。下例假定相关包和本地文件已就绪：

```yaml
- id: subagents
  disabled: true
- insert:
    - id: greeting
      name: '@example/greeting'
      config:
        prefix: Hello
    - id: local-worker
      name: ./plugins/worker.mjs
    - id: indicator
      name: '@example/indicator/frontend/browser'
      runtime: browser
- id: greeting
  name: '@example/greeting'
  config:
    prefix: Welcome
```

`insert` 向根或 `id` 选中的分组添加条目。指定的 `name` 必须匹配原模块，否则跳过该覆盖。显式 `config` 整体替换原值。省略表示继承，`config: {}` 表示采用原生默认值。删除本层覆盖即可恢复继承。要关闭继承的条目，例如文档插件，请保留声明并禁用：

```yaml
- id: documentation
  disabled: true
```

`runtime: browser` 选择浏览器条目，其自身配置为公开数据。分组拥有 `config` 中的子条目。额外依赖用 `inject`，独立服务槽用 `isolate`，拦截用 `intercept`。参见[作用域提供者](scoped-providers.zh.md)和[插件打包](plugins.zh.md)。受信任本地 YAML 可用 `!!js`，HTTP 设置只接收数据。

## 安装与重载

停止该 Home 的所有实例，确认 `PATH` 中有 pnpm，再运行 `mini-harness rescue plugin add ./plugin.tgz`、`add link:./directory` 或 `add @scope/plugin`。显式相对路径以调用目录为起点；默认禁用安装脚本。仅启动内置插件不需要 pnpm。发布组合包时，声明 `"miniHarness": {"bundle": {"patch": "./cordis.patch.yml"}}` 并公开导出这个 YAML 文件。参见[模型提供方示例](../examples/model-provider/README.zh.md)。

pnpm 管理 `dependencies` 和 `pnpm-lock.yaml`；Profile 管理 `miniHarness.profile.bundles`。安装成功后，新增的有效组合按直接依赖名（包括别名）追加；移除依赖或不再声明组合，只移除对应的选择。其余条目和直接 YAML 路径保持原序；恢复依赖或重新添加已禁用的组合都不会启用它。声明无效时保留安装结果，但不写入部分选择。维护中断时，参见[宿主恢复说明](../packages/app/host/README.zh.md)。

旧 npm Profile 只需手动迁移一次：停止该 Home，备份 Profile 和 Home 配置，从清单中仅移除旧宿主依赖，将旧锁文件和安装目录移至备份位置。保留用户补丁、本地插件源码及组合顺序。从新 Profile 复制工作区配置，再对目标 Profile 运行 `mini-harness rescue plugin install`。需要手动迁移，已有工作区设置不会被覆盖。请保留 `packageImportMethod: clone-or-copy`：浏览器资源不能与 pnpm 存储或其他 Profile 共享硬链接。

保存 Profile、Home、组合包或命令行补丁文件会触发协调。无效保存会保留上次接受的运行图，不改写外部编辑的文件。修正后再次保存即可。未变条目保留身份。配置更新没有处理函数接手时重启受影响的激活。更改 JavaScript、依赖、清单策略、启动参数或共享浏览器库需要重启；导入映射变化后还要刷新页面。

[设置](../packages/settings/README.zh.md)在 Loader 事务中核实条目版本，写入所选层前再次核实 YAML 修订号。不会写入命令行层。更高层覆盖或冲突会拒绝编辑。这不是跨进程锁。浏览器激活和发布错误与已提交的 Host 改动分别报告。
