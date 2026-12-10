# Files

Files owns agent file inspection and edit behavior. The independent `ui-files` Client provides the directory tree and `@` path completion. [File Preview](../file-preview/README.md) and [Git Diff](../../git-diff/README.md) own their separate views.

## Usage and activation

The shipped Profile enables the `files` entry. Users can disable it in Plugins. All tools work with or without a workspace. Relative paths resolve from the conversation's working directory (the workspace root or the application's startup directory):

| Tool         | Observable behavior                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`       | Read UTF-8 text by path, with 1-based line offsets. Directories direct the caller to `ls`.                                                                                 |
| `read_image` | Read a supported image by path.                                                                                                                                            |
| `write`      | Create or replace a UTF-8 file and create missing parent directories.                                                                                                      |
| `edit`       | Apply an ordered list of exact replacements. Each `oldText` must occur exactly once in the current intermediate text; all replacements are checked before the final write. |
| `ls`         | List directory entries.                                                                                                                                                    |
| `find`       | Find paths relative to the working directory by glob.                                                                                                                      |
| `grep`       | Search UTF-8 files with a literal or RE2 pattern.                                                                                                                          |

The [tool definitions](src/server/tools.ts) own the argument schemas and limits. For example, `read` accepts `{ "path": "README.md", "offset": 1, "limit": 80 }`, and `edit` accepts `{ "path": "notes.txt", "edits": [{ "oldText": "draft", "newText": "reviewed" }] }`. `write` and `edit` declare `access: 'normal'`; read and search tools are available in both modes.

The browser entry registers a workspace-owned directory tab, composer path completion, and conversation cards for `write` and `edit`. Successful cards show the submitted text or a preview of the ordered replacements from the recorded arguments, including on history replay. The edit preview reads at most 16,384 UTF-16 code units from the submitted replacements. Failed cards show the attempted arguments with the tool error. Open tabs and their lifetime are handled by [UI Layout](../../client/ui-layout/README.md). Files does not own the selected conversation or a second workspace catalog.

## Policy and extension points

The base plugin requires File Access, application paths, Sessions and Tools. Each invocation resolves `harnessFileAccess` through the caller's scoped Context, rather than capturing a possibly replaced provider when advertising tools.

Agent `read`, `read_image` and `ls` use the selected provider's native filesystem access. Writes, edits and search accept absolute paths and paths relative to the working directory, and exclude the application's private state directory. The browser tree and path completion retain their workspace view. Search respects `.gitignore`, skips link traversal and uses bounded traversal and output. [File Access](../file-access/README.md) defines link behavior. UTF-8 text validation, supported image detection, truncation and search budgets live in [tools.ts](src/server/tools.ts) and [search.ts](src/server/search.ts).

The `files-web` adapter consumes the Files service. It serves `/api/workspaces/:id/files/tree` and `/api/workspaces/:id/files/search`. The independent `ui-files` Client entry uses those routes and owns the tree, completion and mutation records. Disabling the Client entry leaves the API and tools available. The routes use the same prepared workspace/session scope and File Access provider as other workspace views. Successful mutations emit `workspace/files-changed`. The Workspaces Web adapter turns those events into `files` projection revisions.

There is no public `mini-harness/files` SDK constructor or Files Config schema. Extensions register their own tools through [Tools](../../tools/README.md), provide a File Access implementation, or contribute a view through [UI Layout](../../client/ui-layout/README.md). They should not import this package's private tool factory.

## Lifetime and testing

Files owns the tools and its Web adapter owns the routes. The browser companion owns the tab and completion contributions. Tool invocations use their Task cancellation signal; file mutations rely on File Access's atomic publication. Unloading the feature removes its contributions without changing workspace files.

The browser directory provider shares reads by workspace and canonical path while each tab retains its own expansion intent. Each expanded directory binds directly to its resource after its view commits; there is no second tree-wide data snapshot or subscription graph. Collapsing a directory releases its descendant reads while preserving their expansion intent for reopening. File invalidations and window focus refresh the provider once. Hidden tabs suspend their demand; another visible consumer can keep the same directory loaded. Final release cancels work, and provider disposal drains pending reads. The Files-owned [`tree` contract](src/shared/tree.ts) declares the optional `miniFileTree` navigation capability consumed by File Preview.

[Policy tests](tests/policy.test.ts) cover explicit reads, workspace-relative and absolute search and writes, and the state exclusion. [Files browser tests](../../../test/browser/files.spec.ts) cover directory navigation, previews and replay of write and edit cards. See [frontend coordination](../../../docs/subsystems/frontend.md) for the neighboring view owners.
