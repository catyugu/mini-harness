# Architecture

mini-harness is a native agent harness distributed as one npm package. The application is a composition of Cordis plugins. The private workspace packages define source ownership. The build assembles the installed manifest and its public exports in `dist`. See [Distribution](development.md#distribution).

## Source, composition and lifetime

The mandatory [plugin composition contracts](code-style/plugin-composition.md) govern the boundaries described here.

| Relationship        | Defined by                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Source ownership    | Workspace manifests and [package directories](packages.md) grouped by related capabilities. |
| Module dependencies | Declared package dependencies and public exports.                                           |
| Plugin composition  | YAML Profiles and Cordis service declarations, including scoped replacements.               |
| Runtime lifetime    | The Fiber owning a service, effect or child composition.                                    |

## Library and Feature boundaries

A **Library** supplies reusable mechanics: Cordis, Loader, generic transport descriptors, projection delivery, observable/view binding and shared controls. A **Feature** owns domain semantics: conversations, provider administration, approval, workspace files or settings views. Directory names alone do not establish this boundary; imports and owned behavior do. Keep related Feature behavior cohesive rather than creating a package for each contract/provider/consumer role.

| Consumer            | May depend on                                                         | Must not depend on                                                                  |
| ------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Generic Library     | Other generic libraries and explicit vocabulary contracts             | Feature implementations or business-specific fallback branches                      |
| Host Feature        | Host services, shared schemas, Library contracts                      | Client implementation, React components or browser runtime                          |
| Client Feature      | Shared wire schemas, Client services, Library contracts               | Host implementation, Node resources or unvalidated generic HTTP reads               |
| React business view | Business props, injected selector hooks, localized text and callbacks | Cordis Context, service objects, direct remote calls or feature store subscriptions |

The single endpoint declaration derives both Host handler input and Client result types and performs boundary validation. Public Config schemas similarly own publication/editability and the Client type. Type assertions do not manufacture a transport contract. The package boundaries are checked in the architecture suite; the build and integration tests verify the browser graph and wire contracts. A proxy, generic adapter or compatibility wrapper does not excuse a reversed dependency.

```mermaid
flowchart TD
  Client[Client Feature] --> Shared[Shared endpoint and Config schemas]
  Host[Host Feature] --> Shared
  Client --> Renderer[Library: Renderer]
  Client --> Transport[Library: Client Transport]
  Host --> Runtime[Library: Cordis and domain-neutral transport]
  View[React business view] --> Props[Injected props, hooks and commands]
  Renderer --> Props
```

## 库与功能边界

Library 提供可复用机制，Feature 拥有业务语义。库不得反向依赖业务实现；Host 不得导入 Client；Client 只通过共享契约调用 Host。组件只接收业务 props、Renderer 注入的选择器 hook、操作回调及本地化文本。服务对象即使藏在闭包、通用代理或泛型断言后，也不能跨过该边界。相关功能应保持内聚，不为形式上的角色分层创建转发包。

## Application composition

Runtime capabilities supply Cordis composition, task scheduling, transports and the browser host. Domain services own sessions, runs, tools, models and workspace state. The selected Profile composes execution, policy and views. Manifest requirements constrain root capabilities independently of the `toggles` presentation policy. Profile entries use the same service, configuration and replacement rules regardless of their identifiers.

```mermaid
flowchart TD
  CLI --> Host
  Host --> Profile[Profile YAML and layers]
  Profile --> Loader[Server Cordis Loader]
  Loader --> Services[Server plugins]
  Services --> Web[Optional Web App]
  Services --> Headless[Optional one-shot headless runner]
  Web --> Browser[Browser Cordis Entry Tree]
  Browser --> Views[Layout and UI contributions]
```

The launcher supplies paths and process controls. Profile boot mounts the Profile Include plugin, which owns YAML declarations and reconciles its children through the Loader. The Web App owns HTTP listening, authentication, shell hosting, and the selection of published browser contributions. The transport provider owns route and upgrade registration. The browser bootstrap starts a browser Context and mounts frontend plugins. Feature packages own their Client logic and Web views. The Web App publishes the Client roster separately from public configuration mirrors; ordinary configuration changes update the affected mirror without remounting successful Client Entries. Failed Client Entries may retry when their own mirrored configuration changes. Profile changes validate and reconcile a candidate before accepting it. Shutdown drains work before closing the Loader. See [composition](subsystems/composition.md) and [Cordis](cordis.md).

## Conversation admission, execution and synchronization

```mermaid
flowchart TD
  Input[Client command] --> Conversation[Conversation admission and scheduling]
  Conversation --> Log[Session Log]
  Conversation --> Tasks[Task lane]
  Tasks --> Strategy[Scoped Run Strategy]
  Strategy --> Agent[Agent model and tool loop]
  Agent --> Boundary[Complete execution boundary]
  Boundary --> Conversation
  Log --> Projection[Plugin-owned reducers]
  Projection --> Sync[Session snapshot and ordered delta]
  Conversation --> Sync
  Sync --> Model[Client Session mirror]
```

Conversation accepts an input durably once and returns its Message ID. The original input and delivery mode are immutable; the delivered branch Entry ID and transformed model-visible content remain distinct. New-session creation uses the Sessions initialization transaction to commit the first input before publication. Revisions use the same admission receipt. Composer clears the matching draft after acceptance, without waiting for a Run or reconstructing server state.

A Run is a Task in a conversation lane. The independent default Run Strategy prepares inputs and orchestrates the generic Agent model/tool loop. At a complete execution boundary Conversation drains Steer inputs in FIFO order, then plugin Session Events. Interrupt cancels the current Run; Queue waits for termination. Pending and failed Steer are timeline projections of the accepted input, while Queue contains the other pending deliveries. Neither creates another logical message.

Sessions drives deterministic domain projections from its branch-aware log/index. Plugins interpret their own records; the shared driver owns cursors, incremental application and reconstruction. Conversation publishes one Session epoch/sequence across durable and transient changes. Detail subscriptions survive Run completion, apply ordered deltas and recover gaps with a snapshot. The lightweight catalog reuses the same Conversation summary without subscribing to token streams. See [execution](subsystems/execution.md), [sessions](subsystems/sessions.md) and [transport](subsystems/transport.md).

## State ownership

| State or resource                                                            | Owner                         |
| ---------------------------------------------------------------------------- | ----------------------------- |
| Profile selection and launch resources                                       | CLI and Profile               |
| Layer reconciliation and accepted YAML persistence                           | Profile Include               |
| Entry Tree, module activation, reconciliation and scoped groups              | Cordis Loader                 |
| Service injection and Fiber effects                                          | Cordis                        |
| Persistent resource scope bindings                                           | Profile Scopes                |
| Plugin-private data and secrets                                              | Plugin Data                   |
| Browser bootstrap and Cordis frontend composition                            | Web Shell                     |
| Asset publication, Web listener and instance credential                      | Web App                       |
| Workspace identity and canonical roots                                       | Workspaces                    |
| Conversation identity, ownership, history, and attachments                   | Sessions                      |
| Physical conversation storage                                                | Session Persistence provider  |
| Live task state, exclusive lanes, capacity and settlement                    | Tasks                         |
| Input admission, scheduling, transcript, queries and Session replay          | Conversation                  |
| Independent tool work, output and completion delivery                        | Background                    |
| Child creation, cooperation, concurrency and initial Run notices             | Subagents                     |
| Context preparation policy, token meter and derived usage statistics         | Context Management            |
| Tool registrations and invocation contract                                   | Tools                         |
| Pi provider configuration and independent contribution generations           | Pi plugin instance            |
| Provider credentials                                                         | Credential document           |
| Native provider templates and protocol execution                             | Pi adapter                    |
| Recent application model                                                     | Model preference              |
| Approval mode, requests and durable grants                                   | Approval                      |
| Conversation terminal IDs and command output                                 | Terminal                      |
| Subprocess and PTY resources                                                 | Process                       |
| HTTP registrations and projection revisions                                  | Transport                     |
| Selected workspace and conversation IDs                                      | Selection                     |
| Browser catalog and viewed terminal result identities                        | Client Sessions               |
| History, branch, Run, replay, queue, errors and mutation guard for a Session | Its Client Session Model      |
| Public Entry configuration mirror and editor projection                      | UI Runtime / Profile owner    |
| Language preference and live dictionary selection                            | Locale / Home Config          |
| Input text, attachments, cursor and drafts                                   | Composer                      |
| Global default delivery mode                                                 | Sending Mode / Profile Config |
| Workspace-owned open tabs and page/dialog contributions                      | UI Layout                     |
| Slot registry, contributions and renderer lifetime                           | UI Slots                      |
| Theme configuration and visual tokens                                        | UI Theme                      |

The owner exposes the authoritative contract; a derived view, historical record or transport projection is not another mutable owner. Client Selection holds IDs. Client Sessions owns the shared current-visit binding and per-session mutation locks. `miniSessions.acquire(id, consumerSignal)` retains an identity-stable Session Model; several views can observe different Sessions at the same time. Each initiated command also retains its model until settlement. Synchronization ends after the final view and command release, without cancelling server execution. Plugin-private data stays in its own identity-keyed provider. Renderer acquires view bindings after commit and subscribes to selected snapshots; its cleanup releases references and drains owned work.

The Pi plugin owns its native provider collection and sparse connection overrides. The model runtime owns scoped selection, and a request binding captures a fixed provider generation. Changing or removing a connection withdraws only that generation. External plugins register contributions independently; management never creates a second routing catalog.

Every public configuration editor distinguishes current value, inherited value, authored override, version and editability. The Profile transaction owns validation, Loader reconciliation and atomic persistence. Locale preference uses the same editor with the Harness Home patch target; dictionaries and metadata change language live without remounting drafts.

## Terminology / 术语

| Term                       | Meaning / 含义                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Entry / 条目               | One persistent plugin declaration and its Loader identity / 单个插件声明及其 Loader 身份                                        |
| Fiber / 激活实例           | The native owner of one activation's resources / 一次激活所持资源的原生拥有者                                                   |
| Model / 模型对象           | An authoritative domain or Client state owner, distinct from an LLM model choice / 领域或客户端状态拥有者，与大语言模型选项区分 |
| Observable / 可观察快照    | Read-only `getSnapshot` and `subscribe` / 只读快照与订阅契约                                                                    |
| Renderer / 渲染器          | Slot selection, hook injection, locale and view lifetime / 插槽选择、hook 注入、本地化和视图生命周期                            |
| Config override / 配置覆盖 | The raw whole-row value authored at a selected patch layer / 指定 patch 层写入的完整原始配置值                                  |
| Endpoint / 端点契约        | Method, path and validating input/output schemas / 方法、路径和可校验的输入输出 schema                                          |

## Extension model

Plugins declare the services they consume and contribute or replace capabilities at existing extension points. Public module specifiers belong to the owning packages. Runtime resource scopes inherit from the configured ancestors. Browser code imports only the published browser-safe modules and shares no server objects. For workspace files and previews see [frontend](subsystems/frontend.md); for HTTP and projection synchronization see [transport](subsystems/transport.md).

Start with [plugin development](cookbook/creating-a-plugin.md), the [plugin reference](plugins.md), or the [package index](packages.md).
