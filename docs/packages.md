# Package index

These private source packages are built into a single npm package. Locate the owning capability here before changing behavior. The categories are navigation, not package namespaces or an import graph. For the global dependency direction see [architecture](architecture.md); installed imports are defined in [root exports](../package.json).

## Composition and platform

- [host](../packages/host/README.md): Profile loading and persistence, Loader setup, and process lifecycle.
- [plugin-api](../packages/plugin-api/README.md): Configuration and scope contracts, resource scope bindings, and plugin data and secrets.
- [plugins](../packages/plugins/README.md): Optional Web plugin catalog and controls for configured entries.
- [settings](../packages/settings/README.md): Settings views, configuration contributions and forwarding edits to the Profile.
- [platform](../packages/platform/README.md): Generic OS, path, JSON and secret-storage helpers.

## Execution

- [tasks](../packages/tasks/README.md): Business-independent async scheduling and task handles.
- [agent](../packages/agent/README.md): Native model-turn loop and prompts.
- [headless](../packages/headless/README.md): One-prompt CLI application using the base execution services.
- [context-management](../packages/context-management/README.md): Context budget, pruning, checkpoints and usage projections.
- [conversation-execution](../packages/conversation-execution/README.md): Conversation run submission and replay.
- [llm](../packages/llm/README.md): Native model protocol and adapter selection.
- [models](../packages/models/README.md): Model catalog, provider data and model preference.
- [tools](../packages/tools/README.md): Tool registration and invocation.
- [background](../packages/background/README.md): Independent tool execution, output and history.
- [subagents](../packages/subagents/README.md): Child conversation delegation policy.

## Data and identity

- [sessions](../packages/sessions/README.md): Conversation identity, history, attachments and deletion.
- [session-fs](../packages/session-fs/README.md): Local file persistence for Sessions.
- [workspaces](../packages/workspaces/README.md): Workspace catalog and canonical roots.

## System capabilities

- [process](../packages/process/README.md): Subprocess and native PTY lifetimes.
- [file-access](../packages/file-access/README.md): Native and workspace directory access.
- [files](../packages/files/README.md): Workspace file tools and browsing.
- [terminal](../packages/terminal/README.md): Native command construction, command approvals, timeout and output, persistent terminals.
- [skills](../packages/skills/README.md): Skill discovery, loading and prompt contributions.

## UI infrastructure

- [transport](../packages/transport/README.md): HTTP registration and projection revision transport.
- [ui-gateway](../packages/ui-gateway/README.md): Browser bootstrap and change feed.
- [ui-runtime](../packages/ui-runtime/README.md): Browser Cordis graph and projection client.
- [ui-slots](../packages/ui-slots/README.md): Outlets, ordered contributions and renderer lifetimes.
- [ui-layout](../packages/ui-layout/README.md): Responsive frame, pages, tabs and dialogs.
- [ui-primitives](../packages/ui-primitives/README.md): Controls, icons and safe Markdown.
- [ui-theme](../packages/ui-theme/README.md): Visual tokens and appearance.

## Interaction features

- [conversation](../packages/conversation/README.md): Conversation views, browser projections, composer and navigation.
- [conversation-title](../packages/conversation-title/README.md): Optional model-generated titles.
- [input](../packages/input/README.md): Message and attachment preparation.
- [file-preview](../packages/file-preview/README.md): Typed resource preview and downloads.
- [git-diff](../packages/git-diff/README.md): Workspace Git status and diffs.
- [session-helper](../packages/session-helper/README.md): Copy and revision actions.
