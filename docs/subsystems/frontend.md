# Frontend composition

The Web interface is a separate Cordis graph. Server services publish a bootstrap and change feed; [UI Runtime](../../packages/client/ui-runtime/README.md) loads browser modules and synchronizes remote projections. Browser features are independent workspaces under `packages/client/` and declare their dependencies just as server features do. The [Web Profile](../../profiles/web.patch.yml) mounts the Agent browser view on the Agent entry. The same configuration owner serves the Web and Headless Profiles.

| Layer                                                          | Owner                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------- |
| Visual tokens and scheme                                       | [UI Theme](../../packages/client/ui-theme/README.md)           |
| Shared controls and icons                                      | [UI Components](../../packages/client/ui-components/README.md) |
| Markdown and math rendering                                    | [UI Markdown](../../packages/client/ui-markdown/README.md)     |
| Outlet registry and renderer selection                         | [UI Slots](../../packages/client/ui-slots/README.md)           |
| Responsive frame, pages, dialogs and workspace tabs            | [UI Layout](../../packages/client/ui-layout/README.md)         |
| Conversation selection, drafts, history and composer contracts | [Conversation](../../packages/client/conversation/README.md)   |
| Configuration UI contributions                                 | [Settings](../../packages/settings/README.md)                  |

The Web Profile composes shared browser services separately from default views. A feature can contribute a page, replace a keyed renderer, or use the same services from its own view. A keyed renderer can replace presentation while keeping drafts, selection and the Run projection. Mounting and disposal belong to the appropriate activation or view lifetime; do not retain a removed view's signal or listeners. Shared components and tokens are optional building blocks; features supply their own React views and native CSS. Direct DOM rendering is limited to isolated renderer hosts, such as Markdown and CodeMirror, and browser APIs that require DOM access. The startup stylesheet declares the reset, theme, primitives, components and layout layers. Unlayered feature styles override these defaults regardless of activation order. Verify narrow and wide layouts.

See the [UI design rules](../code-style/ui-design.md) for visual ownership and component reuse.

## Ownership in the browser

Right Tabs owns workspace panel visibility, ordered resource descriptors and selection. The conversation services synchronize its scope with Selection independently of the workspace badges and navigation. It persists them locally per workspace and lets each feature define restoration data. The frame owns desktop width preferences. It derives the docking and drawer modes from available space, projects them to CSS and ARIA, and keeps the active tab mounted across transitions. Header and Composer place their mounted slot contributions through the shared action component. Each feature retains its own controls, state and styling. Settings navigation uses stable section IDs and metadata owned by the defining Entry.

## Workspace resources

Files owns browsing, search and path completion. Git Diff contributes change views. File Preview renders workspace files, session-owned attachments and draft resources. The server selects the scoped File Access provider; the browser opens typed resources in workspace-owned tabs or media dialogs. Sessions retains original attachment bytes. The raw user text and history preserve the resource reference; presentation is a projection.

See [transport](transport.md), [UI cookbook](../cookbook/adding-a-ui-component.md) and [browser examples](../examples/README.md).
