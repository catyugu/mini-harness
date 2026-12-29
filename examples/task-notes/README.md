# Task notes

English | [中文](README.zh.md)

Use Node.js 22.19 or newer and a matching CLI. Copy this project outside the repository, run `pnpm install --config.package-import-method=clone-or-copy`, `pnpm run build` and `pnpm pack`, then [initialize an unused Web Profile](../README.md). **Initialization overwrites a Profile with the same name.**

```sh
mini-harness docs-example plugin add ./mini-harness-task-notes-1.0.0.tgz
```

Replace the initial `[]` in `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: task-notes
      name: mini-harness-task-notes/host
```

The [Host](src/plugin.ts) and [view](src/web.tsx) derive record ownership from the Entry ID. Choose it before activation; renaming creates a new owner. Start `mini-harness docs-example`, select a tool-capable model and ask it to run `save_task_note`. Under Settings → Task notes change the label and save another note. A blank label is rejected. Existing records keep their saved titles.

## Follow the data

The `./host` export loads `dist/plugin.js` and contributes `./frontend/browser`. The [view](src/web.tsx) shares the [configuration schema](src/shared.ts), registers bilingual renderers and edits the accepted configuration. The [English metadata](locale/en.json) and [Chinese metadata](locale/zh.json) are exported separately from the [view dictionary](src/locale.ts). See [Add plugin settings](../../docs/cookbook/adding-a-settings-page.md).

Use these authenticated paths under `/api/extensions/task-notes`:

| Endpoint                 | Effect                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `PUT /credential`        | Save a nonempty `token` through plugin secrets and report presence only.                                                 |
| `GET /smoke`             | Check the label, setup state and whether a credential exists.                                                            |
| `POST /follow-up`        | Submit `parentId` and `message`. The child uses the committed parent model. Receive `childId`, `runId`, status and text. |
| `POST /cancel-follow-up` | Submit `runId` to cancel an active follow-up while the request waits.                                                    |

Disconnecting ends the wait, not the child Run. See [Run a child agent](../../docs/cookbook/adding-a-subagent-provider.md). Remove the entry to withdraw tools, routes and views. Saved notes still display through their stored metadata. Run `mini-harness stop` and `mini-harness docs-example plugin remove mini-harness-task-notes`.
