# Configuration map

The application uses `~/.mini-harness` (or `MINI_HARNESS_HOME`) for private runtime data. Do not treat all files in this directory as interchangeable settings.

| Concern                                                         | Owner and reference                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Launch options, Profile selection, YAML layers and CLI overlays | [Profiles](profiles.md)                                                          |
| Entry activation and configuration edits                        | [Application composition](subsystems/composition.md)                             |
| Plugin schemas and browser resources                            | [Plugin packaging](plugins.md)                                                   |
| Runtime scope identities and scoped service replacement         | [Scoped providers](scoped-providers.md)                                          |
| Settings UI and configuration contributions                     | [Settings](../packages/settings/README.md)                                       |
| Provider definitions, credentials, model preference             | [Pi provider](../packages/model/provider-pi/README.md)                                     |
| Workspace roots                                                 | [Workspaces](../packages/workspaces/README.md)                                   |
| Conversation permissions, records and attachments               | [Sessions](../packages/session/sessions/README.md)                               |
| Command and terminal execution                                  | [Terminal](../packages/system/terminal/README.md) and [security](../SECURITY.md) |

The built-in [base](../profiles/base.patch.yml) and [Web](../profiles/web.patch.yml) bundles declare the shipped entries. A plugin's native Config schema supplies its actual defaults and validation; read the owning package for semantics. Entry activation and settings updates are coordinated by the Profile, not by independent feature-specific settings files.

For UI workflows see [daily use](user/getting-started.md). For authoring a configuration schema and settings controls see the [settings cookbook](cookbook/adding-a-settings-page.md).

Provider definitions and the recent model are ordinary Entry configuration in the patch layers. The shared `.credentials.yaml` document owns credential references and records; it is not a Profile layer. Workspace roots and ordering are domain state in `storages/workspace.json`, not settings patches. Session histories and plugin-owned application data remain domain storage.

## Public configuration editors

Public and editable fields are separate Config-schema annotations. A Client editor reads evaluated current and inherited values, the target's raw override, its version and editability. The Profile owner checks that version inside Loader serialization, validates and reconciles the candidate, then atomically writes the selected Profile or Home patch. A higher-priority owner rejects an edit. Restore removes the selected override, including preserved raw expressions, rather than submitting defaults from UI code. Other Entries retain their versions and Client identities.

The `locale` Entry persists `preference: en | zh` in Harness Home's `cordis.patch.yml`; when absent, supported browser languages are tried in order. The single Pi Entry owns a sparse provider configuration. Stable provider IDs identify connections and credentials; scoped instances contribute explicitly configured connections. Disabling or reconfiguring one provider preserves other connections. Native removal disables the connection; custom deletion removes a credential only when no other configured instance references that ID.

## 配置拥有者

Profile 是配置的唯一持久化拥有者。公开字段与可编辑字段由同一份 schema 声明；界面分别显示生效值、继承值、本层覆盖和配置版本。修改、验证、Loader 协调与原子落盘属于同一个串行事务。版本冲突、上层覆盖或激活失败不会留下半提交配置，恢复继承不会把界面默认值写进文件。

语言偏好保存在 Home patch，跨 Profile 共享。Pi 条目拥有稀疏的提供方配置，提供方 ID 负责连接与凭据寻址；独立的作用域配置可引用同一凭据，仍被引用的凭据不会因删除连接而移除。
