# Git Diff

Provides read-only Git status and diff inspection at a registered workspace's repository root. It owns the Git inspection routes and workspace-panel contributions. Files owns browsing and editing; File Preview owns ordinary previews; UI Layout owns the tabs.

## Activation and use

The [web Profile](../../profiles/web.patch.yml) enables `@catyugu/mini-harness/git-diff/host` as `git-diff`. Open the workspace panel and choose **Git changes**, then select a file to open its diff tab. The plugin has no configuration schema; its public Endpoint contracts are exported by `@catyugu/mini-harness/git-diff`. It can be disabled independently of file browsing and previews.

The [Host entry](src/server/host.ts) requires Routes, Workspaces and Profile Scopes on the server. Each request selects File Access and Process in the validated workspace or session scope. The browser requires `miniTabs` and `miniProjections`. A local `git` executable must be available.

## Inspection contract

| Route                                       | Behavior                                                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/workspaces/:id/files/changes`     | Returns availability, a list of paths with Git's two-column status, and truncation information when applicable. |
| `GET /api/workspaces/:id/files/diff?path=…` | Returns staged and working-tree diffs for a path; untracked text is read through File Access.                   |

The workspace root must be the repository root. A non-repository, missing Git installation or nested workspace produces an unavailable explanation rather than a misleading empty repository. No commit, stage, checkout or other repository mutation is exposed.

[`GitInspection`](src/server/git.ts) bounds output and execution time, disables external diff/text conversion and filesystem-monitor commands, and treats paths as literal pathspecs. It validates requested paths through File Access; deleted files need no live target, while existing targets are checked before reading. Binary or metadata-only changes are reported as such. These are fixed Git inspection commands issued through the selected Process provider, not Shell tool invocations or Task Runtime jobs. The provider owns process termination and draining; Git Diff owns the bounded inspection output.

## Tab and request lifetime

The [browser contribution](src/browser/diff-view.tsx) registers separate change-list and diff tab types. Each belongs to its workspace and survives conversation navigation. Providers share reads by workspace and canonical path, and own file-invalidation and focus listeners. A tab releases its consumer lease when closed; the final release or a newer refresh cancels the request and its Git process. Unloading Git Diff revokes its panel entry and tabs and waits for provider reads to finish cleanup.

Views refresh on file invalidations, window focus and tab activation, and expose explicit refresh controls for changes from external programs. They do not continuously watch Git. Server output and displayed lines are bounded; the view marks truncated results. Operational Git failures are reported in the tab with a message suitable for retrying a refresh.

## Verification

[Git inspection tests](tests/git.test.ts) cover staged, unstaged and untracked files, repository handling and out-of-scope paths. [File-view tests](../../test/browser/files.spec.ts) cover diff tabs and refreshing after an agent write.

See [Workspaces](../workspaces/README.md), [File Access](../files/file-access/README.md), [UI Layout](../client/ui-layout/README.md), and [frontend composition](../../docs/subsystems/frontend.md).
