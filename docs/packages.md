# Package index

English | [中文](packages.zh.md)

Use these links to find who owns a behavior. Source grouping is not a public import path. For exact declarations, open `modules` in [Documentation](../packages/documentation/README.md). For composition and runtime boundaries see [architecture](architecture.md).

Browse by source directory: [profile](../packages/profile/README.md), [context](../packages/context/README.md), [agent](../packages/agent/README.md), [app](../packages/app/README.md), [attachments](../packages/attachments/README.md), [client](../packages/client/README.md), [conversation](../packages/conversation/README.md), [files](../packages/files/README.md), [model](../packages/model/README.md), [plugins](../packages/plugins/README.md), [session](../packages/session/README.md), [approval](../packages/approval/README.md), [background](../packages/background/README.md), [process](../packages/process/README.md), [skills](../packages/skills/README.md), [terminal](../packages/terminal/README.md), [tools](../packages/tools/README.md), [workspaces](../packages/workspaces/README.md), [tooling](../packages/tooling/README.md).

## Profiles and platform

- [profile](../packages/profile/profile/README.md): Independent pnpm Profile boot; installed host exports resolve at runtime
- [host](../packages/app/host/README.md): Instance identity, admission and process control
- [headless](../packages/app/headless/README.md): One-prompt CLI
- [web-app](../packages/app/web-app/README.md): Listener, browser bootstrap and publication
- [plugin-manager](../packages/plugins/plugin-manager/README.md): Plugin catalog and controls
- [scopes](../packages/plugins/scopes/README.md): Resource identities and bindings
- [plugin-data](../packages/plugins/plugin-data/README.md): Entry-owned storage and credentials
- [platform](../packages/platform/README.md): Paths, storage and host mechanisms
- [settings](../packages/settings/README.md): Versioned edits and settings views
- [documentation](../packages/documentation/README.md): Installed guides and declarations
- [inspect](../packages/inspect/README.md): Installed packages, Entry status and public configuration schemas
- [test-support](../packages/test-support/README.md): Isolated Cordis tests, temporary Profiles, local models and session tools

## Execution

- [tasks](../packages/tasks/README.md): Scheduling and task handles
- [agent](../packages/agent/agent/README.md): Model turns and execution events
- [prompt](../packages/agent/prompt/README.md): Scoped prompt assembly
- [prompt-defaults](../packages/agent/prompt-defaults/README.md): Default instructions
- [tools](../packages/tools/tools/README.md): Scoped tool registration and invocation
- [background](../packages/background/background/README.md): Independent tool jobs
- [subagents](../packages/subagents/README.md): Child sessions and delegation
- [auto-continue](../packages/auto-continue/README.md): Recovery and bounded follow-ups
- [context-management](../packages/context/context-management/README.md): Request budgets and compaction
- [questions](../packages/questions/README.md): Questions, waiting and late answers

## Model integration

- [llm](../packages/model/llm/README.md): Protocol and adapters
- [models](../packages/model/models/README.md): Model directory
- [provider-pi](../packages/model/provider-pi/README.md): Pi connections and administration
- [model-selection](../packages/model/model-selection/README.md): Model selection policy
- [model-preference](../packages/model/model-preference/README.md): Recent explicit model choice
- [model-audit](../packages/model/model-audit/README.md): Model request replay

## Conversation and persistence

- [sessions](../packages/session/sessions/README.md): Identity, branches and deletion
- [session-fs](../packages/session/session-fs/README.md): Filesystem persistence
- [conversation](../packages/conversation/conversation/README.md): Inbox, Run strategy and browser session models
- [input](../packages/conversation/input/README.md): Message preparation and presentation data
- [sending-mode](../packages/conversation/sending-mode/README.md): Default delivery mode
- [ai-session-title](../packages/session/ai-session-title/README.md): Initial and generated titles
- [agent-reasoning](../packages/agent/agent-reasoning/README.md): Reasoning records and rendering
- [tool-policy](../packages/tools/tool-policy/README.md): Tool access
- [message-actions](../packages/conversation/message-actions/README.md): Copy, edit and fork actions

## Workspace and operating system

- [workspaces](../packages/workspaces/workspaces/README.md): Registered roots and scope
- [file-access](../packages/files/file-access/README.md): Filesystem operations
- [files](../packages/files/files/README.md): Agent file tools and browser tree
- [attachments](../packages/attachments/README.md): Shared originals, upload drafts and history access
- [file-upload](../packages/files/file-upload/README.md): Independent streaming uploads
- [file-preview](../packages/files/file-preview/README.md): Previews and downloads
- [client-file-preview](../packages/files/client-file-preview/README.md): Replaceable browser preview and directory navigation
- [git-diff](../packages/git-diff/README.md): Read-only change inspection
- [skills](../packages/skills/skills/README.md): Instruction discovery and loading
- [process](../packages/process/process/README.md): Process and PTY lifetime
- [terminal](../packages/terminal/terminal/README.md): Commands and persistent terminals
- [approval](../packages/approval/approval/README.md): Approval requests and grants

## Browser and transport

- [transport](../packages/transport/README.md): Routes, authenticated calls and changes
- [ui-runtime](../packages/client/ui-runtime/README.md): Observables, projections and resources
- [ui-slots](../packages/client/ui-slots/README.md): Registration, selection and rendering
- [ui-layout](../packages/client/ui-layout/README.md): Pages, tabs and dialogs
- [ui-primitives](../packages/client/ui-primitives/README.md): Shared controls and content
- [locale](../packages/locale/README.md): Dictionaries and language preference
- [ui-theme](../packages/ui-theme/README.md): Visual tokens and appearance
- [tool-presentation](../packages/tool-presentation/README.md): Tool cards and renderer dispatch
