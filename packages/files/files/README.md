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

Agent `read`, `read_image` and `ls` use the selected provider's native filesystem access. Writes, edits and search accept absolute paths and paths relative to the working directory. The browser tree and path completion retain their workspace view. Search respects `.gitignore`, skips link traversal and uses bounded traversal and output. [File Access](../file-access/README.md) defines link behavior. UTF-8 text validation, supported image detection, truncation and search budgets live in [tools.ts](src/server/tools.ts) and [search.ts](src/server/search.ts).

The `files-web` adapter consumes the Files service. It serves `/api/workspaces/:id/files/tree` and `/api/workspaces/:id/files/search`. The independent `ui-files` Client entry uses those routes and owns the tree, completion and mutation records. Disabling the Client entry leaves the API and tools available. The routes use the same prepared workspace/session scope and File Access provider as other workspace views. Successful mutations emit `workspace/files-changed`. The Workspaces Web adapter turns those events into `files` projection revisions.

There is no Files SDK constructor or Config schema. Extensions register their own tools through [Tools](../../tools/README.md), provide a File Access implementation, or use the browser contracts below. They should not import this package's private tool factory.

## Browser composition

Import `mini-harness/files/views` for the public tree and navigator contracts. They augment the ordinary Slot/Factory maps; there is no separate view registry.

| Position                                 | Scope and input                                                                                     | Behavior                                                                                                                                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidebar.files.tree` factory             | Root; `FileTreeInput`                                                                               | Controlled flat entries, implied parent directories, natural directory-first order, expansion, current row/ref, search highlighting, localized directory states and row actions. Every file entity uses the shared `FileTypeIcon`. |
| Tree local `accessory`                   | Root; `{ entry }`                                                                                   | Independent content beside each main row action, selected per factory occurrence.                                                                                                                                                  |
| `sidebar.files.navigator` factory        | Session-maybe; workspace ID, pane identity, root path, active/page flags, current path and `onOpen` | Loads directories/search through the existing scoped endpoints. `page` keeps the navigator visible; other occurrences share visibility with their toggle.                                                                          |
| `sidebar.files.navigator.toggle` factory | Session-maybe; the same workspace and pane                                                          | Shows/hides that pane's navigator. Opening focuses search; Escape returns focus to the visible toggle.                                                                                                                             |
| `sidebar.right.tab.files.actions`        | List/session-maybe; workspace ID and absolute directory path                                        | Toolbar contributions inside the navigator. Host-native actions must validate their own path mapping.                                                                                                                              |

The navigator factories use session-maybe because mini-harness can browse a registered workspace before a conversation exists. Explicit session occurrences keep their real session identity; no synthetic session is created. The root tree receives only caller-owned data and actions. Its local accessories therefore remain root scoped.

Navigator hosts may use its public `[data-files-navigator]` element and `--navigator-width` preference for adjacent-pane layout. The native preview uses container CSS to show the navigator alone in a narrow pane and alongside the document in a wider pane. The resize separator supports pointer input and Left/Right keys. Disabling File Preview leaves directory navigation and search available, with file-open actions disabled in the native Files tab; an extension navigator's own `onOpen` remains independent.

The directory tab has one descriptor format, `{ path, sessionId? }`. An explicit session stays pinned to that real session, while an ordinary open inherits the tab host’s scope. The tab key includes both path and optional session origin, so two sessions never merge the same directory tab. Restoration validates and restores that descriptor. The directory tab registers only its identity/persistence codec with `miniTabs`; its body/title and guide entry use the shared keyed slots. `@` completion receives the originating workspace and view scope from Composer and reports failures to that composer's identity, even if selection changes during a read. Suggestions carry `{ path, kind }` file metadata. Mutation cards use `tool.call.toolview` and local parts of `tool.call.card`; their persisted record owner and wire tool names are unchanged.

## Lifetime and testing

Files owns the tools and its Web adapter owns the routes. The browser companion owns the tab and completion contributions. Tool invocations use their Task cancellation signal; file mutations rely on File Access's atomic publication. Unloading the feature removes its contributions without changing workspace files.

The browser directory provider shares reads by workspace, explicit session scope and canonical path (or search query). A navigator projects its retained directory leases into controlled tree inputs, reusing that projection during width/focus changes; the provider remains the only owner of loaded directory data. A pane owns expansion, search, visibility and width choices, keyed by workspace, session scope and caller-supplied pane identity. Its last navigator/toggle occurrence releases those choices. Collapsing a directory releases descendant reads while retaining expansion intent. File invalidations and window focus refresh the provider once. Hidden tabs suspend their demand; another visible consumer can keep the same directory loaded. Final release cancels work. The Files-owned [`tree` contract](src/shared/tree.ts) declares the optional `miniFileTree.open(path, { workspaceId, sessionId? })` navigation capability consumed by File Preview.

[Policy tests](tests/policy.test.ts) cover explicit reads, workspace-relative and absolute search and writes. [Files browser tests](../../../test/browser/files.spec.ts) cover directory navigation, previews, replay of write/edit cards, and the [file-view extension example](../../../docs/examples/file-views/README.md). See [frontend coordination](../../../docs/subsystems/frontend.md) for the neighboring view owners.
