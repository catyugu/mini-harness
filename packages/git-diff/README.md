# Git Diff

English | [中文](README.zh.md)

Open **Git changes** in the workspace panel and select a file. The registered workspace must be the repository root and `git` must be available. A nested directory, missing executable or non-repository produces an explanation, not an empty change list. The Web Entry `git-diff` loads `@catyugu/mini-harness/git-diff` independently of previews.

## Read-only inspection

The public contracts are in `@catyugu/mini-harness/git-diff/shared`. No operation stages, commits or checks out files.

| Request                                     | Result                                                |
| ------------------------------------------- | ----------------------------------------------------- |
| `GET /api/workspaces/:id/files/changes`     | Availability, paths, two-column status and truncation |
| `GET /api/workspaces/:id/files/diff?path=…` | Staged and working-tree diffs, or untracked text      |

Requests use scoped [File Access](../files/file-access/README.md) and [Process](../process/process/README.md), literal paths and bounded Git output, without external diff or text conversion. Tabs share reads by workspace and canonical path. A newer refresh or the last tab closing cancels pending work. Changes refresh on invalidation, focus, activation or manual request; there is no continuous Git watcher.
