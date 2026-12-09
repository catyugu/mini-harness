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

## Dependency direction

```mermaid
flowchart TD
  Host --> Cordis
  PluginManager --> Host
  PluginManager --> UIGateway
  Agent --> LLM
  Agent --> Tools
  ConversationExecution --> Sessions
  Sessions --> SessionPersistence
  DefaultExecution --> ConversationExecution
  DefaultExecution --> Agent
  ConversationExecution --> Tasks
  Subagents --> ConversationExecution
  Background --> Tasks
  Background --> Tools
  Terminal --> Tools
  Terminal --> Process
  Terminal --> Approval
  Approval --> Sessions
  Background --> ConversationExecution
  Subagents --> Sessions
  Subagents --> Tasks
  ConversationController --> ConversationExecution
  ConversationController --> Sessions
  Conversation --> SharedProtocol
  ConversationController --> SharedProtocol
  Conversation --> Layout
  Layout --> Slots
```

This is a selected capability dependency map, not a complete import graph. Arrows point from consumer to provider. The [package index](packages.md) covers every source package. The framework and platform libraries provide generic mechanisms; the domain layers compose them into execution and persistent conversations; presentation and optional feature plugins consume those contracts.

## Host and Client boundary

The Host runs native plugins and owns execution, configuration and persistent state. The Client runs a distinct Cordis entry tree, owns interaction state and renders remote projections. They communicate through HTTP and event streams, not direct service references. The Host publishes browser entry specifiers and configuration, never imports Client implementations.

The source tree groups Client applications and UI infrastructure in `packages/client/`, and remote controllers in `packages/api/`. All browser implementations belong to independent UI workspaces under `packages/client/`. Host plugins never contain browser implementations; the Profile composes a Host entry with its Client counterpart. Both faces may depend on pure `src/shared` contracts, which never augment either side's service registry. Neither face imports the other, including type-only imports. Cordis and its loader are shared runtime mechanisms, not a shared application context.

The root TypeScript solution has no source files. Shared, Host and Client are independent composite projects; test projects are separate from production. The Host uses Node types and the Client uses browser types. The build stages their outputs into a single npm package. The architecture test enforces these import directions.

## Application composition

Runtime capabilities supply Cordis composition, task scheduling, transports and the browser host. Domain services own sessions, runs, tools, models and workspace state. The default application selects execution, policy and views in its Profile. The `core:` identifier prefix groups runtime entries in Settings. Profile entries use the same service, configuration and replacement rules regardless of their identifiers.

```mermaid
flowchart TD
  CLI --> Host
  Host --> Profile[Profile YAML and layers]
  Profile --> Loader[Server Cordis Loader]
  Loader --> Services[Server plugins]
  Services --> Gateway[Optional Web Gateway]
  Services --> Headless[Optional one-shot headless runner]
  Gateway --> Browser[Browser Cordis Entry Tree]
  Browser --> Views[Layout and UI contributions]
```

The launcher supplies paths and process controls. Host mounts the Profile Include plugin, which owns YAML declarations and reconciles its children through the Loader. The Web Gateway publishes the browser composition from the Profile and Loader state. Each browser mounts that composition in its own Context. Configuration changes reconcile a candidate before accepting it. Shutdown drains work before closing the Loader. See [composition](subsystems/composition.md) and [Cordis](cordis.md).

## Message execution

```mermaid
flowchart TD
  UI[Client input] --> Execution[Conversation Execution commits Inbox input]
  Execution --> Tasks[Task Runtime]
  Tasks --> Strategy[Scoped run strategy]
  Strategy --> Agent[Agent turn loop]
  Agent --> LLM[Selected LLM adapter]
  LLM --> Agent
  Agent --> Tools[Tool Executor]
  Execution --> Log[SessionLog]
  Execution --> Replay[Run replay]
  Log --> UI
  Replay --> UI
```

A Run is a Task with a conversation-specific lane and durable projection. Conversation Execution resolves the scoped execution strategy from Cordis. The Inbox admits messages to existing conversations. A new Session can be published with an opening input already bound to its initial Run. Model selection is a scoped policy. The default strategy prepares inputs and orchestrates Agent turns. Agent executes native model turns; the LLM adapter translates the protocol and Tools invokes the selected tool provider through its Cordis Fiber. Subagents submit independent child conversation runs through the same contracts. The client reads durable history and transient replay. Foreground tools publish through the same Run record service as other contributors. See [execution](subsystems/execution.md) and [sessions](subsystems/sessions.md).

## State ownership

| State or resource                                                           | Owner                        |
| --------------------------------------------------------------------------- | ---------------------------- |
| Profile selection and launch resources                                      | Host                         |
| Layer reconciliation and accepted YAML persistence                          | Profile Include              |
| Entry Tree, module activation, reconciliation and scoped groups             | Cordis Loader                |
| Service injection and Fiber effects                                         | Cordis                       |
| Persistent resource scope bindings                                          | Profile Scopes               |
| Plugin-private data and secrets                                             | Plugin Data                  |
| Browser bootstrap, assets, Web listener and instance credential             | UI Gateway                   |
| Workspace identity and canonical roots                                      | Workspaces                   |
| Conversation identity, ownership, history, and attachments                  | Sessions                     |
| Physical conversation storage                                               | Session Persistence provider |
| Live task state, exclusive lanes, capacity and settlement                   | Tasks                        |
| Run admission, settlement, replay, inbox delivery, revisions and transcript | Conversation Execution       |
| Independent tool work, output and completion delivery                       | Background                   |
| Child creation, cooperation, concurrency and initial Run notices            | Subagents                    |
| Context preparation policy, token meter and derived usage statistics        | Context Management           |
| Tool registrations and invocation contract                                  | Tools                        |
| Provider credentials/catalog, recent application model                      | Models                       |
| Approval mode, requests and durable grants                                  | Approval                     |
| Conversation terminal IDs and command output                                | Terminal                     |
| Subprocess and PTY resources                                                | Process                      |
| HTTP registrations and projection revisions                                 | Transport                    |
| Selected workspace and conversation IDs                                     | Selection                    |
| Browser Session metadata and list summaries                                 | Sessions Data                |
| Current Run history, live replay and queue projection                       | Run Projection               |
| Drafts, sending mode and input submission                                   | Composer                     |
| Workspace-owned open tabs and page/dialog contributions                     | UI Layout                    |
| Slot registry, contributions and renderer lifetime                          | UI Slots                     |
| Theme configuration and visual tokens                                       | UI Theme                     |

The owner exposes the authoritative contract; a derived view, historical record or transport projection is not another mutable owner.

## Extension model

A capability seam consists of a service definition, providers implementing it, and consumers using it. A provider and consumer depend on the definition, never on one another's private implementation. Package boundaries follow actual cohesive capabilities, not the number of roles. Plugins declare the services they consume and contribute or replace capabilities at existing extension points. Public SDK specifiers belong to the owning packages. Runtime resource scopes inherit from the configured ancestors. Browser code imports only the published browser-safe modules and shares no server objects. For workspace files and previews see [frontend](subsystems/frontend.md); for HTTP and projection synchronization see [transport](subsystems/transport.md).

Start with [plugin development](cookbook/creating-a-plugin.md), the [SDK reference](plugins.md), or the [package index](packages.md).
