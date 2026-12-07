# Native session storage

mini-harness owns conversation history, branching, run state, queued input and
context replacements. The model adapter receives a projection of this history and does not
open or write session files.

## Files and ownership

[Session FS](../packages/session/session-fs/README.md) is the default persistence provider. [Sessions](../packages/session/sessions/README.md) owns conversation and record semantics across providers.

`~/.mini-harness/sessions.json` is the version 2 conversation catalog. Each record
contains `id`, `workspaceId`, `ownerId`, `origin`, `title`, `titleSource` and `createdAt`.
`ownerId` identifies the owning conversation in the same workspace. It controls scope inheritance and recursive deletion.
`origin` is immutable provenance for a fork and holds the source `sessionId` and `entryId`. A null entry ID denotes empty history. The source may be deleted after creation.
Workspace identity is stored separately in `workspaces.json`. An unbound conversation has `workspaceId: null`.

Each conversation has one native JSONL file under
`~/.mini-harness/sessions/<workspace-hash>/<conversation-id>.jsonl`. Session FS resolves this path from catalog identity. Sessions owns the writer lifetime and exposes durable record operations through `SessionLogPort`. Unbound conversations use the `sessions/unbound/` directory. Session directories must remain
inside managed storage; symlinked directories, symlinked files, aliased hardlinks
and files replaced while open are rejected. New directories use mode `0700` and
new log files use `0600` where supported.

Original uploads are stored under `<conversation-id>/attachments/<sha256>` beside the JSONL file. The original name, MIME type, byte size and content identity are recorded in message or inbox presentation metadata. The store validates and flushes the uploads before acknowledging input; identical bytes share a file only within the same conversation. Historical model inputs remain in the log.

Sessions owns the durable envelope, sequence, ancestry and logical record indexes. The version 2 `session` header specifies the JSONL format. Every later line contains a
native event, a monotonically increasing `seq`, a stable hexadecimal `id`, a
`parentId`, an ISO timestamp and a SHA-256 checksum. Native entry IDs contain 32
hexadecimal characters and are scoped to the session. The parent references an earlier
history node in the same log or is null. Unsupported catalog and log versions are rejected before recovery can modify them.

The [model request ledger](../packages/conversation/conversation-execution/README.md) uses the `runs/model-requests` namespace. A `model-request` entry stores request settings, purpose and `taskId` before streaming. A manual compaction has a Task ID even when it runs outside a Conversation Run. Its parent identifies the active branch snapshot. Each `model-attempt` entry references its request ID and stores timing and provider usage when available. The optional Model Audit plugin stores replay data separately in `runs/model-audit`. Its `messagesPatch` splices only changed messages into the request's branch snapshot, including transforms and compaction inputs.
A content-addressed `tool-schema` record stores each distinct advertised tool list once
per conversation. Model requests refer to its SHA-256 hash via `toolSchema`.
`requestSnapshot(log, id)` from `mini-harness/conversation-execution/model-audit` reconstructs the validated exact model-visible
input for audit and retry. The session ID comes from the log header.

An `executor-response` diagnostic preserves the original model response when an executor translates it into the native protocol.

The tool journal records a completed side effect as a session-scoped plugin record before transforming the result.
A successful transform commits a branch record referencing the raw execution.
It saves only a reversible JSON splice when the content differs; an unchanged result stores no
second copy of the tool output. Projections and the model reconstruct the accepted content,
never the raw content. Tool executions, tool schemas and model requests are operational entries:
they do not advance the selected branch or appear as chat messages. A failed result transform
commits a safe error and preserves the original execution only for auditing.

## Appending and recovering

The default backend appends one complete JSON record followed by a newline, then calls
`fsync` before returning. The in-memory projection advances and publishes its commit only after that
write succeeds. A write failure closes the writer so a subsequent append cannot
hide a partial record. Creating or atomically replacing a log also synchronizes
its containing directory on platforms that support directory synchronization.

On open, the reader verifies the header, checksums, sequence, unique entry IDs,
record envelopes and ancestry. A final record without its terminating newline is
an unacknowledged partial write. Writable recovery truncates it after the complete prefix has
been verified; read-only inspection validates and ignores the incomplete tail without modifying the file. Invalid complete lines, invalid checksums, unknown events and
invalid ancestry stop loading without rewriting the history.

Conversation Execution uses `runs/history` to track admission and settlement. An initialized session with a Run also has a `runs/opening-input` record bound to that admission. Both are session-scoped. Startup settles an unfinished Run as interrupted, including a Run that had only been admitted. Its opening input is never delivered by another Run.

Plugins recover unfinished executions through their own record identities. Before a later agent turn,
Conversation Execution closes any unfinished tool calls with explicit interrupted results;
it never retries an unknown tool outcome automatically.

## Conversation branches and projections

Transcript stores user, assistant and tool messages as records in the `conversation/message` namespace. Its payload carries typed content-block arrays. Every transcript message belongs to a Run. Tool results carry a single terminal state. Results recovered from unfinished calls retain the originating Run ID. Assistant messages carry a required stop reason; optional error diagnostics never determine that reason.

The event stream has one append sequence and a selected leaf. A branch is the path from the root to a history node. `heads()` derives the terminal nodes from those parent links. A selected leaf may be an intermediate node or null.

| Entry                                                        | Changes the leaf       | Belongs to branch history |
| ------------------------------------------------------------ | ---------------------- | ------------------------- |
| Branch-scoped record, including messages and context splices | Selects the new entry  | Yes                       |
| Session-scoped record                                        | No                     | No                        |
| `branch-selection`                                           | Selects its `parentId` | No                        |

Only history nodes can serve as anchors. Selection checks the expected leaf and writes a durable event when the selected position changes. Replay restores that selection in sequence order. A revision atomically appends the edited user message at the original message's parent. Both operations require an idle session, the expected leaf and an empty pending Inbox. A revision checks the Inbox again before committing its prepared input. Each path remains available through the same conversation log.

The read projection exposes:

- `timeline`: the selected branch's visible messages and display records, plus applicable run terminations, with stable identities and presentation metadata.
- `entries`: effective model messages paired with their source entry IDs after applying branch replacements. A checkpoint uses its replacement record's ID.
- `model`, `thinkingLevel` and `leafId`: the selected branch's settings and identity.
- `run`: the current Task state or the latest settlement on the selected path. A settled attempt with no accepted input is visible only at the history node referenced by its settlement.

Conversation Execution exposes pending and failed deliveries through `harnessConversationExecution.queue()`.

A context splice record applies one or more ordered replacements to the parent branch's effective model messages as one durable write. A splice can preserve source identities for one-for-one edits. Full history continues to use the original records. A branch-scoped record can carry plugin-owned display descriptors, independently of its domain fields. Each descriptor selects its own content or a source path within the event. Context Management uses this mechanism to display a committed summary without storing it twice. The effective context is updated incrementally as the branch advances and can be read without building the display timeline.

Model requests may record measured input counts, the input budget and the uncalibrated estimate used for usage calibration. Conversation settings store plugin-owned values without advancing the branch. A null value removes a setting.

Each user message retains its original input presentation and origin alongside the accepted model input. The inbox ID is present for a queued delivery. Model selection is optional. Assistant messages and tool results carry no user input metadata. Transcript validates writes and checks loaded entries on first interpretation. Preparation can
change the model-visible content while the interface keeps the submitted text and
attachment labels. When preparation changes images, the presentation retains the
original images for display and editing. Accepted skill instructions are stored with
the model-visible input, so changing a skill file leaves prior turns intact. Assistant reasoning signatures, tool call
signatures, usage and opaque provider continuation metadata survive round trips
through the log.

## Independent forks

A fork copies one committed path into a new conversation with its own ID, Inbox and execution lane. It preserves entry IDs and timestamps, writes a fresh sequence and checksums, and copies the original uploads referenced by that path. After a fork, both conversations still refer to the same workspace and its live files.

Conversation Execution takes the committed branch prefix through the requested position. If that prefix ends within an unfinished tool-call batch, it ends the snapshot before the Assistant message that opened the batch, including when some results have already arrived. The fork's origin records the final inherited entry, or null when the prefix is empty. The source keeps running with its own branch and Inbox.

The prefix contains the committed transcript, model selection, context splices and self-contained branch records. Accepted tool results become ordinary transcript messages containing the accepted content. Copied user messages retain their input presentation and omit the delivery ID. Session-scoped records stay in the source. A plugin can project inherited state from branch records in a stable domain namespace. Private `plugin:<instanceId>` records and display metadata retain the original instance address as history, while a differently scoped instance reads its own namespace.

Sessions journals the destination identity before creating storage, validates the source path and attachment hashes, and publishes the catalog entry only after closing the initialized writer. Startup removes resources still listed in `pendingCleanup`. If catalog acknowledgement fails, restart reads the persisted catalog before deciding which resources to remove.

## Durable inbox

Conversation Execution commits accepted messages as session-scoped plugin records with a stable delivery ID and mode. Origin metadata identifies user input, agent and plugin messages, and task notifications. It can record the sender Session and Task. Consuming a message commits the model-visible record with the same delivery ID, so replay can reconstruct pending messages and conversation history together.

A durable pause persists Stop across restarts. The next user message clears the pause in the same acceptance record. Unpaused pending messages can start a new Run after settlement or startup. Cancelling a pending message writes an explicit acknowledgement and leaves its identity available for idempotency checks.

## Export and permanent deletion

Export uses document version 4 and includes conversation metadata and each full
native JSONL string in `log`, plus an `attachments` map of content identities to base64 originals. Selecting a session includes its owned descendants. Export includes provenance and its own log and attachments even after the source session is removed. Active
conversations must be stopped before exporting, so each export is a coherent
snapshot. Sessions encodes the same export for every provider.

Deletion first marks the selected tree as unavailable, drains registered participants, checks storage can be removed safely and closes its writers. Sessions commits catalog removal together with the cleanup journal, releases scoped configurations and instances, then asks the provider to remove history and attachments. Restart finishes any remaining cleanup. Deleting a workspace
cascades through its conversations while retaining the user's project files.
There is no archive state.

## Extension records

A `LogRecord` supplies the data to append. A committed `SessionEntry` adds sequence, identity and ancestry. Plugin records carry a typed payload under an explicit namespace. Domain namespaces name stable record semantics independently of the active plugin instance; private records use `plugin:<instanceId>`. Display descriptors separately identify their renderer and producer. A branch-scoped record may carry multiple display descriptors in `displays`, each identifying its renderer by plugin ID and kind, with a title and either a presentation payload or an explicit source path. Display metadata leaves the model context unchanged. The source is resolved from the committed event. A display attached to a transcript message follows that message’s Run ID. A standalone display recorded during a Run stores its group in the entry’s `displayGroup`. Forks preserve that group with the display, and standalone displays recorded outside a Run have no Run group. A producer can assign a stable record ID before the durable event is written. Live records use the same renderer and a generic set/append/remove protocol, with independent text channels and a snapshot of active records. The committed display replaces its live counterpart by ID; individual stream chunks are not persisted. Plugin records advance the branch by default. A record with `scope: 'session'` stays outside the branch, carries no display descriptors, and remains queryable by namespace. A plugin can list attachment identities in `attachments` to retain original bytes in an export. Deleting a conversation removes all of its records.

The [Questions plugin](../packages/questions/README.md#service-and-persistence) records openings, answers and closures as session-scoped events. Its events stay with the presentation session when a branch is forked.

## Retry identity

A failed Run records the stable entry ID of its accepted input. If the Run failed before acceptance, the entry ID is null. An explicit retry retrieves the input from its transcript entry or, for an unaccepted opening submission, from the Run's `runs/opening-input` record. Missing attachment content requires user input before resubmission.

File Preview reads stored attachment bytes through the conversation attachment endpoint. Workspace references remain part of the original user text and resolve through File Access when opened.
