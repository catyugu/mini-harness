# Package index

The source tree keeps related private packages together at any workspace depth. An enclosing directory groups source by ownership. The package manifest names the workspace and declares its imports and exports. All packages build into one npm package. See [Architecture](architecture.md) for dependency direction and [Distribution](development.md#distribution) for the installed exports.

## Composition and platform

- [profile](../packages/app/profile/README.md): Profile addressing, inspection, module resolution and Cordis boot/close.
- [host](../packages/app/host/README.md): Home process ownership, instance control and detached startup.
- [scopes](../packages/plugins/scopes/README.md): Scope identity, ranking and resource bindings.
- [plugin-data](../packages/plugins/plugin-data/README.md): Entry-owned data and credentials.
- [plugins](../packages/plugins/plugins/README.md): Optional Web plugin catalog and controls for configured entries.
- [settings](../packages/settings/README.md): Host configuration-editor routes and Locale Config; Client Settings owns dialog composition.
- [platform](../packages/platform/README.md): Generic OS, path, JSON and secret-storage helpers.

## Execution

- [tasks](../packages/tasks/README.md): Business-independent async scheduling and task handles.
- [agent](../packages/agent/agent/README.md): Native model-turn loop and its Web settings.
- [prompt](../packages/agent/prompt/README.md): Scoped prompt composition.
- [prompt-defaults](../packages/agent/prompt-defaults/README.md): Default prompt contributions.
- [auto-continue](../packages/auto-continue/README.md) handles bounded recovery and optional autonomous follow-ups.
- [agent-reasoning](../packages/conversation/agent-reasoning/README.md): Optional reasoning records and rendering.
- [model-audit](../packages/conversation/model-audit/README.md): Optional model request replay and diagnostics.
- [tool-policy](../packages/conversation/tool-policy/README.md): Conversation tool access.
- [headless](../packages/app/headless/README.md): One-prompt CLI application using the base execution services.
- [context-management](../packages/context-management/README.md): Context budget, pruning, checkpoints and usage projections.
- [conversation](../packages/conversation/conversation/README.md): Input admission, delivery scheduling, transcript, queries and Session synchronization; independently replaceable Run Strategy.
- [llm](../packages/model/llm/README.md): Native model protocol and adapter selection.
- [models](../packages/model/models/README.md): Provider-independent model directory and selector.
- [provider-pi](../packages/model/provider-pi/README.md): Optional Pi adapter, provider configuration and administration.
- [model-selection](../packages/model/model-selection/README.md): Default model selection policy.
- [model-preference](../packages/model/model-preference/README.md): Recent user model selection.
- [tools](../packages/tools/README.md): Tool registration and invocation.
- [background](../packages/background/README.md): Independent tool execution, output and history.
- [subagents](../packages/subagents/README.md): Child conversation creation and cooperation within an ownership tree.

## Data and identity

- [sessions](../packages/session/sessions/README.md): Conversation identity, history, attachments and deletion.
- [session-fs](../packages/session/session-fs/README.md): Local file persistence for Sessions.
- [workspaces](../packages/workspaces/README.md): Workspace catalog and canonical roots.

## System capabilities

- [process](../packages/system/process/README.md): Subprocess and native PTY lifetimes.
- [file-access](../packages/files/file-access/README.md): Native filesystem access and a base-directory view.
- [files](../packages/files/files/README.md): Workspace file tools and browsing.
- [terminal](../packages/system/terminal/README.md): Native command construction, timeout and output, persistent terminals.
  - [approval](../packages/system/terminal/approval/README.md): Optional Terminal approval requests, decisions and grants.
- [skills](../packages/skills/README.md): Skill discovery, loading and prompt contributions.

## Client layer

Shared UI packages live in `packages/client/`; domain-owned browser implementations can live in their owning package under `src/browser/`. The UI-independent Transport browser implementation lives in `packages/transport/src/browser/`. Host domain packages own business state, configuration and API contracts; Host API adapters expose services and projections through Transport. Client packages consume those contracts and own browser interaction state, views and contributions. Host implementation modules must not import Client implementation modules. The architecture test enforces this dependency direction.

Client entries may be composed independently of route adapters. A feature requires a shared remote contract with ordinary Cordis `inject`; the Client runtime projects live Host capabilities without coupling them to provider Entry IDs. Disabling an independent Client does not stop the domain service or route adapter. A Host-owned companion instead follows its owner's activation and configuration identity.

The Library/Feature rules in [Architecture](architecture.md#library-and-feature-boundaries) apply within packages as well as across them. Generic Runtime, Renderer and transport modules cannot import Feature implementations. Shared schemas are browser-safe vocabulary owned by the relevant contract; do not duplicate DTOs or use unchecked generics for remote data.

## UI infrastructure

- [transport](../packages/transport/README.md): Host HTTP registration, authenticated Client calls and projection revision transport.
- [web-app](../packages/app/web-app/README.md): HTTP listener, shell hosting and browser publication.
- [Web Shell](../packages/app/web-app/src/browser/index.html): Browser Cordis startup, activation and projection delivery.
- [ui-runtime](../packages/client/ui-runtime/README.md): Client observables, remote stores and configuration models.
- [ui-slots](../packages/client/ui-slots/README.md): Outlets, ordered contributions and renderer lifetimes.
- [ui-layout](../packages/client/ui-layout/README.md): Responsive frame, pages, tabs and dialogs.
- [ui-primitives](../packages/client/ui-primitives/README.md): Shared native controls and icons.
- [tool-presentation](../packages/tool-presentation/README.md): Tool-record presentation, keyed tool views and the ordinary tool-card fallback.
- [locale](../packages/client/locale/README.md): Typed English/Chinese namespaces, live metadata translation and the Home language preference.
- [ui-theme](../packages/ui-theme/README.md): Visual tokens and appearance.

## Interaction features

- [questions](../packages/questions/README.md) provides timed Agent questions and late answers via the Inbox.

- [client-conversation](../packages/conversation/conversation/README.md): Conversation views, ID selection, identity-stable Client Session Models, drafts and navigation.
- [sending-mode](../packages/conversation/sending-mode/README.md): Global default delivery mode for newly accepted user messages.
- [conversation-title](../packages/conversation/conversation-title/README.md): Independent deterministic and model-generated title plugins.
- [input](../packages/conversation/input/README.md): Message and attachment preparation.
- [file-preview](../packages/files/file-preview/README.md): Typed resource preview and downloads.
- [git-diff](../packages/git-diff/README.md): Workspace Git status and diffs.
- [session-helper](../packages/client/session-helper/README.md): Copy, revision and assistant-turn fork actions.

## 包边界说明

源码中的工作区包按职责组织，发布时仍组合为单个 npm 包。库提供通用机制，功能包负责业务状态和行为。Host 与 Client 通过共享 endpoint 和 Config schema 通信，Host 不加载浏览器实现。会话模型、提供方连接与配置持久化各有单一拥有者，不增加只转发默认值、缓存副本或订阅的中间服务。
