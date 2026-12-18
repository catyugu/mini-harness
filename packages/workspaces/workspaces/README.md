# Workspaces

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/workspaces` and inject `harnessWorkspaces`. Use the returned identity rather than hashing a path. Registration canonicalizes an existing absolute directory and reuses its ID.

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import '@catyugu/mini-harness/workspaces';

export function registerProject(ctx: Context, absolutePath: string) {
  return ctx.harnessWorkspaces.register(absolutePath, 'My project');
}
```

## Catalog and scope

The `workspace` Entry persists labels, order and roots in `storages/workspace.json` under Harness Home, not in Profile settings. An empty catalog starts with `default-workspace`. The first saved workspace is the default. Supply each ID exactly once to `reorder`. Committed edits emit `workspaces/changed`. The `workspace-web` adapter supplies routes and the `miniWorkspaces` browser projection.

Use `retain(id)` to keep a workspace registered through synchronous publication and dispose the handle immediately afterwards. Use `resolveRoot` to verify physical identity. The `workspace:<id>` scope selects providers. `harnessWorkspaces.files` verifies session membership and resolves [File Access](../../files/file-access/README.md). Browser paths use slash-separated relative components and `.` for the root. Lexical normalization does not establish physical containment.

## Removal

`remove` reserves the workspace, then calls `harnessWorkspaceSessionRemoval`. Without that provider it fails without shortening the catalog. [Sessions](../../session/sessions/README.md) drains and permanently deletes conversation trees. The workspace loses its scope and catalog entry, **not its project files**. Do not initiate removal in a Profile lifecycle callback. A client disconnect stops waiting, not an admitted operation; shutdown waits for it.

Registration, renaming and ordering reread the current catalog under a short lease. Other processes see the result on their next lookup. Removal reserves the workspace across session deletion, without holding the catalog lease. A session cannot be published into a workspace being removed.

Import pure workspace paths from `@catyugu/mini-harness/workspaces/shared`. Workspace file consumers keep the original workspace and optional session in `WorkspaceFileScope`. A `WorkspaceFilePath` ties that scope to a relative path; `workspaceFileInput` derives the scoped request.
