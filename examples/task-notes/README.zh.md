# 任务笔记

[English](README.md) | 中文

使用 Node.js 22.19 或更新版本和配套 CLI。将工程复制到仓库外，执行 `pnpm install --config.package-import-method=clone-or-copy`、`pnpm run build` 和 `pnpm pack`，再[初始化未使用的 Web Profile](../README.zh.md)。**初始化会覆盖同名 Profile。**

```sh
mini-harness docs-example plugin add ./mini-harness-task-notes-1.0.0.tgz
```

将 `~/.mini-harness/profiles/docs-example/cordis.patch.yml` 中初始的 `[]` 替换为：

```yaml
- insert:
    - id: task-notes
      name: mini-harness-task-notes/host
```

[Host](src/plugin.ts)和[视图](src/web.tsx)从条目 ID 取得记录归属。首次挂载前可自选 ID，改名后按新所有者处理。启动 `mini-harness docs-example`，选择支持工具调用的模型，请它执行 `save_task_note`。在“设置 → 任务笔记”中修改标签，然后再保存一条笔记。空白标签会被拒绝。已有记录保留保存时的标题。

## 追踪数据

`./host` 出口加载 `dist/plugin.js` 并挂载 `./frontend/browser`。[视图](src/web.tsx)共用[配置 Schema](src/shared.ts)，注册双语渲染器并编辑已接受的配置。[英文元数据](locale/en.json)和[中文元数据](locale/zh.json)单独导出，不与[界面词典](src/locale.ts)混用。详见[添加插件设置](../../docs/cookbook/adding-a-settings-page.zh.md)。

以下路径均位于 `/api/extensions/task-notes` 下，请求需要认证：

| 端点                     | 作用                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `PUT /credential`        | 通过插件秘密存储保存非空 `token`，只返回是否存在。                                                |
| `GET /smoke`             | 查看标签、初始化状态及凭据是否存在。                                                              |
| `POST /follow-up`        | 提交 `parentId` 和 `message`。子对话使用父对话已提交的模型，返回 `childId`、`runId`、状态和文本。 |
| `POST /cancel-follow-up` | 在请求等待时提交 `runId`，取消仍在运行的跟进任务。                                                |

断开连接只结束等待，不会终止子 Run。详见[运行子智能体](../../docs/cookbook/adding-a-subagent-provider.zh.md)。移除条目后，工具、路由和视图一并撤销，已保存的笔记仍可通过其元数据显示。依次执行 `mini-harness stop` 和 `mini-harness docs-example plugin remove mini-harness-task-notes`。
