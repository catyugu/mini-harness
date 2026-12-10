# Workspaces

Workspaces owns registered project roots, stable workspace identities, labels and ordering. It supplies workspace scopes and publishes the `workspaces/changed` event after catalog commits. [Conversation](../conversation/conversation/README.md) owns browser navigation and selected conversations; [Sessions](../session/sessions/README.md) owns conversations attached to a workspace.

## Public API and usage

The `mini-harness/workspaces` export declares `WorkspacePort` and `harnessWorkspaces`. A consumer injects that service and uses the catalog rather than deriving its own workspace IDs:

```ts
import type { Context } from 'mini-harness/cordis';
import 'mini-harness/workspaces';

export function registerProject(ctx: Context, absolutePath: string) {
  return ctx.harnessWorkspaces.register(absolutePath, 'My project');
}
```

Registration canonicalizes an existing absolute directory, reuses its identity if already registered, and persists a new catalog record otherwise. The configuration directory and its descendants cannot be workspace roots. `get` reports a missing workspace; `resolveRoot` verifies that a root still resolves to the registered identity. Consumers should call `assertAvailable` before starting work that must not race workspace removal.

The [server API](src/server/api.ts) also exposes listing, renaming, complete-order replacement, browsing and removal participation. `reorder` requires every currently registered ID exactly once. `remove` reserves the workspace and calls its current `harnessWorkspaceSessionRemoval` provider before updating the catalog.

## Activation and projections

The base bundle loads `mini-harness/plugins/workspaces` as `workspace`. The `workspace-web` adapter consumes the Workspace service. It adds HTTP routes and revision notices and publishes the [client package](../../client/workspaces/README.md) browser module that provides [`miniWorkspaces`](../../client/workspaces/src/browser/api.ts). The browser service owns the catalog projection, directory browsing and workspace mutations.

The adapter maps committed catalog changes to the `workspaces` projection and workspace file changes to the `files` projection. Membership changes also notify Profile scope composition. Plugins that need to offer workspace-scoped configuration can use the domain's `workspace:<id>` address instead of maintaining another identity table.

There is no plugin-specific Config schema. The registry persists its domain unit at `storages/workspace.json` under the application home, following the DSH single-unit storage layout (unit identity, global order, and keyed workspace records). It is domain data, not plugin configuration. Sessions retain ownership of conversation membership. On first creation it registers the startup working directory; later starts preserve the saved catalog. `defaultId` prefers the startup directory if registered, then the first saved workspace.

## Removal and lifetime

Removing a workspace marks it unavailable, awaits registered domain participants, forgets its Profile scope and persists the shortened catalog. Sessions provides the removal capability, draining and permanently deleting the workspace's conversation trees. When the authority is unavailable, removal fails without changing the workspace catalog, rather than orphaning persisted conversations. Removal from a Profile lifecycle callback fails with a conflict before it reserves the workspace. The actual project directory and its files stay on disk.

A disconnected HTTP client stops waiting for removal; the catalog still owns settlement of the admitted operation. Shutdown rejects new removals and drains admitted removals. Runtime scope keys stay stable for the resource's application lifetime across service reactivation and are released when the resource is removed.

## File views

File-facing features share the internal [workspace file resolver](src/server/file-scope.ts): it verifies a requested session belongs to the workspace, prepares the selected resource scope, resolves the current File Access provider and excludes private harness state. [File Access](../files/file-access/README.md) owns directory confinement; individual features own their content limits and presentation.

The shared [file preview capability](../../client/workspaces/src/browser/file-preview.ts) and [file link navigation](../../client/workspaces/src/browser/file-navigation.ts) let conversation views and file browsers use a replaceable preview provider without importing its implementation. The provider owns presentation selection.

Browser file views use [workspace-relative paths](src/shared/path.ts). The canonical form uses slash-separated components, removes redundant separators and dot segments, and represents the root as `.`. Unmatched parent components are retained for File Access to resolve; case, backslashes, and percent escapes are not rewritten. This is lexical identity, not physical file identity: symbolic links, hard links and filesystem-specific case aliases are not merged. Native absolute paths are outside the browser resource contract. Each file-view plugin normalizes its paths before opening tabs and rejects noncanonical stored paths on restoration.

## Testing

[Workspace API tests](../../test/system/workspace-api.test.ts) cover identity, registration, ordering, persistence and cleanup. [Scoped-provider tests](../../test/plugins/composition.test.ts) cover provider resolution, and [session registry tests](../session/sessions/tests/registry.test.ts) cover dependent conversation deletion. See [configuration](../../docs/configuration.md) and [session coordination](../../docs/subsystems/sessions.md) for the surrounding flow.
