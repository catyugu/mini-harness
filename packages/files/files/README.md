# Files

English | [中文](README.zh.md)

The `files` Entry exposes tools with or without a workspace. Relative paths start at the workspace root or, if unbound, the application startup directory. Absolute paths are accepted. The scoped [File Access](../file-access/README.md) provider determines filesystem behavior.

Browser extensions can import the public type `DirectoryProps` from `@catyugu/mini-harness/files/client` to type a `files.tree` factory contribution without loading its renderer.

| Tool         | Behavior                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| `read`       | UTF-8 text with one-based line offsets                                                                      |
| `read_image` | A supported image                                                                                           |
| `write`      | Create or replace UTF-8 text, creating parent directories                                                   |
| `edit`       | Ordered exact replacements; every `oldText` must occur once in the intermediate text before the final write |
| `ls`         | Directory entries                                                                                           |
| `find`       | Paths matching a glob                                                                                       |
| `grep`       | Literal or RE2 search in UTF-8 files                                                                        |

Only the two mutation tools require `access: 'normal'`. Search respects `.gitignore`, skips links and bounds traversal and output. A successful mutation emits `workspace/files-changed`.

## Browser surface

`files-web` serves the workspace tree and search routes. The `miniFileTree.open(file)` browser service takes a complete `WorkspaceFile` and keeps its session when opening a directory. `ui-files` supplies the tree, `@` completion and tool cards. Removing the browser contribution leaves routes and tools available. Cards use recorded arguments for historical edits, not today's file contents. [File Preview](../file-preview/README.md) and [Git Diff](../../git-diff/README.md) own their respective tabs.

The root is no longer a shared import: move existing imports of endpoint contracts and their types from `@catyugu/mini-harness/files` to `@catyugu/mini-harness/files/shared`. The root now only activates the Host route adapter for `files-web`.
