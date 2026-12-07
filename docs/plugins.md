# Plugin SDK and packaging

Expose compiled JavaScript files in your npm package's `exports`. Declare a server plugin with `module` and a browser plugin with `browser` in `cordis.yml`. Both forms accept a default Cordis plugin export or named `apply`, `inject`, `provide` and `Config` exports. Review plugins before enabling them because they run trusted JavaScript with the application's permissions. See the [security model](../SECURITY.md).

## Activation and resources

Use a package name, an exported package subpath, or an explicit path to a compiled file. Package authors can also export a YAML bundle and import it through `include`. Declare a compatible `mini-harness` peer dependency in npm plugins. See [Profiles](profiles.md), the [creation cookbook](cookbook/creating-a-plugin.md), and the [Task notes package](examples/task-notes/package.json).

The installed `mini-harness` manifest defines the public SDK. The build collects shipped entries from the workspace packages and exports them under `mini-harness/plugins/*`. Host maps server SDK imports to the running installation, and the browser uses an import map for browser-safe SDK exports. See [Distribution](development.md#distribution) and [Cordis](cordis.md).

### Browser entries

A paired entry may select its browser module explicitly or get its companion from the active server module's `metadata.browser` or `plugin.json`. Set `browser: false` to suppress its publication. Server modules name the configuration fields they expose and let the browser edit in `metadata.publicConfig`. Browser-only entries receive their YAML configuration. Keep credentials in `harnessPluginSecrets`.

A browser-only entry declares `browser` directly and runs wholly in the browser. For editable settings, declare one `module` that exports the native `Config` and metadata for its browser module and styles. Keep the host module, browser module and styles in the same plugin package. The host validates Profile edits and the browser receives the accepted configuration. See the [Example panel cookbook](cookbook/adding-a-ui-component.md) and [UI Theme](../packages/ui/ui-theme/README.md).

Optional presentation metadata (`title`, `description`, and `icon`) supplies labels for the Web catalog. For external browser assets, `browserDirectory` can designate a dedicated public build directory. Use an ordered `styles` list in YAML or `browserStyles` in browser metadata. With neither, CSS in the public directory is discovered. External assets use versioned URLs, while shipped modules use their canonical compiled URLs. See [UI Gateway](../packages/web/ui-gateway/README.md) for publication and [Settings](../packages/settings/README.md) for configuration views.

## Find the owning contract

| Capability                                                       | Reference                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tasks, runs and native Agent                                     | [Tasks](../packages/tasks/README.md), [Conversation Execution](../packages/conversation/conversation-execution/README.md), [Agent](../packages/agent/agent/README.md)                                                                                                 |
| Tool registration and execution                                  | [Tools](../packages/tools/README.md)                                                                                                                                                                                                                                  |
| Model source and transport                                       | [Models](../packages/model/models/README.md), [LLM](../packages/model/llm/README.md)                                                                                                                                                                                  |
| Session ownership, branches, forks and workspace access          | [Sessions](../packages/session/sessions/README.md), [persistence providers](../packages/session/sessions/README.md#providing-persistence), [Workspaces](../packages/workspaces/README.md)                                                                             |
| Process and files                                                | [Process](../packages/system/process/README.md), [File Access](../packages/files/file-access/README.md)                                                                                                                                                               |
| Plugin configuration, scope keys, data, secrets and observations | [Plugin API](../packages/plugins/plugin-api/README.md), [Plugins](../packages/plugins/plugins/README.md), [scoped providers](scoped-providers.md)                                                                                                                     |
| HTTP and projection updates                                      | [Transport](../packages/transport/README.md), [UI Runtime](../packages/web/ui-runtime/README.md)                                                                                                                                                                      |
| Browser contributions                                            | [UI Slots](../packages/ui/ui-slots/README.md), [UI Layout](../packages/ui/ui-layout/README.md), [Conversation](../packages/conversation/conversation/README.md), [File Preview](../packages/files/file-preview/README.md), [Settings](../packages/settings/README.md) |

For user input through a custom tool or across sessions, use the [Questions service](../packages/questions/README.md#service-and-persistence).

The [package index](packages.md) lists the rest of the shipped capabilities. The [examples](examples/README.md) use the public SDK; use them instead of importing private workspace modules.
