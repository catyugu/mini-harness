# Native session storage

English | [中文](session-log.zh.md)

[Sessions](../packages/session/sessions/README.md) owns record identity, ancestry, projections and writer lifetime. [Session FS](../packages/session/session-fs/README.md) owns the default physical layout and file indexes. A model adapter receives a projection, not a writable history.

## Files under Harness Home

| Path                           | Contents                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `sessions/records/<id>.json`   | Identity, generation, workspace, owner, fork origin, title, creation time and order    |
| `sessions/records/.cleanup`    | Only the IDs and workspace bindings awaiting reclamation                               |
| `sessions/<prefix>/<id>.jsonl` | Version 4 log; the prefix is the first 16 characters of the workspace ID, or `unbound` |
| `attachments/<id>/<sha256>`    | Original uploads deduplicated within one conversation                                  |
| `storages/workspace.json`      | Workspace registry, separate from session metadata                                     |

Before upgrading, stop all instances and back up the entire Home. The first CLI launch with Session FS imports a version 3 `sessions.json` offline, including outstanding cleanup. It installs the complete set of headers before renaming the original to `sessions.json.v3.bak`. It does not rewrite logs or uploads. If interrupted, restart the same version with all instances stopped. A conflicting backup or an unsupported version stops import; do not merge directories by hand. Never run old and new releases against the same Home.

Do not edit live logs. Replacing a Profile does not isolate session storage.

## Append and recovery

The `session` header precedes newline-terminated events. Each has an increasing `seq`, a 32-digit hexadecimal `id`, `parentId`, timestamp and SHA-256 checksum. A parent references an earlier history node or is null. Uploads are validated and flushed before acceptance. Appends call `fsync` before publishing changes. A write fault closes the writer.

The reader checks framing, checksums, order, identity and ancestry. A final line without a newline is unacknowledged. After verifying the complete prefix, read-only inspection ignores the tail and writable recovery can truncate it. A corrupt complete line stops loading; there is no repair by silently dropping history.

## Branches and forks

A selected leaf can be an intermediate node or null. `heads()` lists terminal nodes. A revision appends at the original message's parent after checking the expected leaf. The old path remains available.

| Record                                          | Leaf effect   | Independent fork                   |
| ----------------------------------------------- | ------------- | ---------------------------------- |
| History, including messages and context splices | Advance       | Copy selected path                 |
| `category: 'state'`                             | None          | Latest value per namespace and key |
| `category: 'execution'`                         | None          | Exclude                            |
| `branch-selection`                              | Select parent | Exclude                            |

`ownerId` controls inherited scope and recursive deletion. `origin` records where a fork came from and can outlive the source. A fork retains entry IDs, timestamps and referenced uploads but gets a new sequence, checksums, Inbox and execution lane. Workspace files remain shared. A missing result in a partial tool batch becomes a cancelled result in the model projection, not a retry or a new log entry.

## Messages, tools and display

`conversation/message` records user and assistant messages. The original presentation can differ from prepared model content, including expanded skills. The tool journal records each execution fact once. A transformed delivery references the fact and can store a reversible splice. The model sees accepted results; execution queries retain original outcomes.

Context splices replace effective messages without changing full history. Display descriptors in `displays` refer to a payload or an event path; `displayGroup` retains Run attribution. Durable display replaces live content by ID. Neither presentation nor per-chunk updates implicitly become model input. Use a private `plugin:<instanceId>` namespace for instance-owned records.

## Delivery and diagnostics

[Conversation](../packages/conversation/conversation/README.md) persists accepted inputs, acknowledgements and pauses independently of the selected branch. Stop pauses automatic delivery across restarts. A new user input can resume it. `runs/history` tracks admission and settlement. At startup an unfinished Run is only a candidate for recovery. The instance that acquires the writer checks the latest log again before marking it interrupted. Live writers and already settled Runs are left alone. Retry before delivery reuses the accepted message; after delivery it continues the branch.

`runs/model-requests` records request settings and `taskId` before streaming, including independent manual compaction. Attempts reference the request and can add timing and provider usage. [Model Audit](../packages/conversation/model-audit/README.md) stores replay data separately, referring to content-addressed tool schemas and message changes.

## Export and deletion

Export requires idle conversations and includes owned descendants. The version 4 export contains metadata, full JSONL in `log` and base64 originals in `attachments`. Treat it as sensitive. Deletion seals the tree, drains participants, atomically hides the tree and then removes scoped configuration and storage. Startup finishes committed cleanup. There is no archive. Workspace removal does not delete project files.
