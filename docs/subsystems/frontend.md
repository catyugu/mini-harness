# Frontend composition

The Web interface is a separate Cordis graph. Server services publish a bootstrap and change feed; the [Web Shell](../../packages/app/web-app/src/browser/index.html) loads browser modules and synchronizes remote projections. Browser features declare their dependencies just as server features do. The [Web Profile](../../profiles/web.patch.yml) mounts the Agent browser view on the Agent entry. The same configuration owner serves the Web and Headless Profiles.

| Layer                                                                             | Owner                                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Visual tokens and scheme                                                          | [UI Theme](../../packages/ui-theme/README.md)                      |
| Shared controls and icons                                                         | [UI Primitives](../../packages/client/ui-primitives/README.md)     |
| Markdown and math rendering                                                       | [UI Primitives](../../packages/client/ui-primitives/README.md)     |
| Tool-record dispatch and shared tool cards                                        | [Tool Presentation](../../packages/tool-presentation/README.md)    |
| Outlet registry and renderer selection                                            | [UI Slots](../../packages/client/ui-slots/README.md)               |
| Responsive frame, pages, dialogs and workspace tabs                               | [UI Layout](../../packages/client/ui-layout/README.md)             |
| Conversation selection, independent Session Models, drafts and composer contracts | [Conversation](../../packages/conversation/conversation/README.md) |
| Configuration UI contributions                                                    | [Settings](../../packages/settings/README.md)                      |

The Web Profile composes shared browser services separately from default views. Renderer injection provides business components with typed selectors, commands and locale; they do not hold Context or domain services. A feature can contribute a page, replace a keyed renderer, or use the same services from its own view. A keyed renderer can replace presentation while keeping drafts, selection and each independently retained Client Session Model. Mounting and disposal belong to the appropriate activation or view lifetime; do not retain a removed view's signal or listeners. Shared components and tokens are optional building blocks; features supply their own React views and owner-imported CSS Modules. Global CSS contains only the theme and native reset; one feature cannot depend on another component’s private selectors. Direct DOM rendering is limited to owned editor hosts such as CodeMirror and browser APIs that require DOM access. Markdown content is a pure React tree under `MarkdownText`. The startup stylesheet declares the reset, theme, primitives, components and layout layers. Feature modules place their rules in the declared component or layout layer; component names and geometry stay with their owner. Verify narrow and wide layouts.

See the [UI design rules](../code-style/ui-design.md) for visual ownership and component reuse.

Tool Presentation owns the tool-record contribution and its keyed child views under the existing `tool-presentation` Entry. Specialized tool features import its ordinary `ToolCard` and `ToolOutput` components directly. Tool Presentation's Browser entry references Conversation's public history types without loading its runtime implementation; timeline placement stays with Conversation, and tool-card styles stay with Tool Presentation.

## Ownership in the browser

Right Tabs owns workspace panel visibility, ordered resource descriptors and selection. The conversation services synchronize its scope with Selection independently of the workspace badges and navigation. It persists them locally per workspace and lets each feature define restoration data. The frame owns desktop width preferences. It derives the docking and drawer modes from available space, projects them to CSS and ARIA, and keeps the active tab mounted across transitions. Header and Composer render their slot contributions directly in feature-owned Flexbox groups. Native wrapping keeps all controls reachable and preserves mounted DOM identity without an overflow wrapper or a measured boundary cache. Each feature retains its own controls, state and styling. Settings navigation uses stable section IDs and metadata owned by the defining Entry.

## Workspace resources

Files owns browsing, search and path completion. Git Diff contributes change views. File Preview renders workspace files, session-owned attachments and draft resources. The server selects the scoped File Access provider; the browser opens typed resources in workspace-owned tabs or media dialogs. Sessions retains original attachment bytes. The raw user text and history preserve the resource reference; presentation is a projection.

See [transport](transport.md), [UI cookbook](../cookbook/adding-a-ui-component.md) and [browser examples](../examples/README.md).

## Client state and localization

`miniSessions.acquire(id, signal)` retains one Session Model shared by consumers of that identity. It owns history, branch, replay, queue, failures and the mutation guard. Selected IDs are separate interaction state, and changing selection releases only that view's claim. Other views and initiated commands may keep the model alive; synchronization ends after their final release without stopping server work. See [Client Conversation](../../packages/conversation/conversation/README.md) for command and initial-connection ownership.

Public Config mirrors have Entry identity and independent lifetime. A ConfigForm adds inherited/override/version/editability metadata to that read-only source, while Profile owns every commit. Locale uses the Home target. Feature dictionaries and bilingual static metadata are resolved by Renderer, so language changes do not recreate settings controls, dialogs or drafts.

客户端会话模型按 ID 独立持有，选择状态只决定视图当前指向。只读配置镜像按 Entry 持有，Profile 负责提交。Renderer 统一注入选择器 hook、操作回调和本地化，业务组件不直接读取服务；语言变化与普通配置更新保持组件身份。
