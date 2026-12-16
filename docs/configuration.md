# Configuration map

English | [中文](configuration.zh.md)

Harness Home defaults to `~/.mini-harness`. Set `MINI_HARNESS_HOME` before starting the CLI to isolate configuration, credentials, workspace registrations and history. Do not treat every file there as a Profile patch.

| Concern                | Owner and storage                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Launch and composition | [Profiles](profiles.md): manifest policy, bundles and `cordis.patch.yml` layers                                                                              |
| Editable fields        | [Settings](../packages/settings/README.md): versioned Profile or Home transaction                                                                            |
| Language               | [Locale](../packages/client/locale/README.md): `preference: en` or `preference: zh` in the Home patch; absent follows the browser                            |
| Model connections      | [Pi](../packages/model/provider-pi/README.md): provider settings in patch layers, secrets in `.credentials.yaml`                                             |
| Workspace catalog      | [Workspaces](../packages/workspaces/README.md): `storages/workspace.json`                                                                                    |
| Conversation data      | [Sessions](session-log.md): catalog, logs and original uploads                                                                                               |
| Tool permissions       | [Tool policy](../packages/conversation/tool-policy/README.md) and [Approval](../packages/system/terminal/approval/README.md): independent conversation state |

## What changes on save?

The Entry's native schema supplies defaults and distinguishes public from editable fields. The editor separates evaluated values, inheritance and the current override. Saving checks the Entry version, validates, reconciles and persists the change. A higher-priority override or stale edit can prevent the write. Restore removes this target's override; it does not hard-code UI defaults into the lower layer.

See [daily use](user/getting-started.md), [scoped providers](scoped-providers.md) or [building a settings page](cookbook/adding-a-settings-page.md). Keep credentials out of public schemas.
