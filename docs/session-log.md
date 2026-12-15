# Native session storage

mini-harness owns conversation history, branching, run state, queued input and
context replacements. The model adapter receives a projection of this history and does not
open or write session files.

## Files and ownership

[Session FS](../packages/session/session-fs/README.md) is the default persistence provider. [Sessions](../packages/session/sessions/README.md) owns conversation and record semantics across providers.

`~/.mini-harness/sessions.json` is the version 3 conversation catalog. Each record
contains `id`, `workspaceId`, `ownerId`, `origin`, `title`, `titleSource` and `createdAt`.
`ownerId` identifies the owning conversation in the same workspace. It controls scope inheritance and recursive deletion.
`origin` is immutable provenance for a fork and holds the source `sessionId` and `entryId`. A null entry ID denotes empty history. The source may be deleted after creation.
Workspace identity is stored in the workspace domain unit at `storages/workspace.json`. An unbound conversation has `workspaceId: null`.

Each conversation has one native JSONL file under
`~/.mini-harness/sessions/<workspace-hash>/<conversation-id>.jsonl`. Session FS resolves this path from catalog identity. Sessions owns the writer lifetime and exposes durable record operations through `SessionLogPort`. Unbound conversations use the `sessions/unbound/` directory. Session directories must remain
inside managed storage; symlinked directories, symlinked files, aliased hardlinks
and files replaced while open are rejected. New directories use mode `0700` and
new log files use `0600` where supported.

Session FS stores original uploads under `<application-home>/attachments/<conversation-id>/<sha256>`. Catalog version 3 requires this layout; version 2 is rejected without modifying the old catalog or files. No migration is provided. The original name, MIME type, byte size and content identity are recorded in message or inbox presentation metadata. The store validates and flushes the uploads before acknowledging input; identical bytes share a file only within the same conversation. Historical model inputs remain in the log.

Sessions owns the durable envelope, sequence, ancestry and logical record indexes. The version 4 `session` header specifies the JSONL format. Every later line contains a
native event, a monotonically increasing `seq`, a stable hexadecimal `id`, a
`parentId`, an ISO timestamp and a SHA-256 checksum. Native entry IDs contain 32
hexadecimal characters and are scoped to the session. The parent references an earlier
history node in the same log or is null. Unsupported catalog and log versions are rejected before recovery can modify them.

The [model request ledger](../packages/conversation/conversation/README.md) uses the `runs/model-requests` namespace. A `model-request` entry stores request settings, purpose and `taskId` before streaming. A manual compaction has a Task ID even when it runs outside a Conversation Run. Its parent identifies the active branch snapshot. Each `model-attempt` entry references its request ID and stores timing and provider usage when available. The optional Model Audit plugin stores replay data separately in owner-bound `plugin:<instanceId>` audit records. Its `messagesPatch` splices only changed messages into the request's branch snapshot, including transforms and compaction inputs.
A content-addressed `tool-schema` record stores each distinct advertised tool list once
per conversation. Model requests refer to its SHA-256 hash via `toolSchema`.
`requestSnapshot(log, id)` from `@catyugu/mini-harness/model-audit` reconstructs the validated exact model-visible
input for audit and retry. The session ID comes from the log header.

The tool journal records each settled execution once as a fact. Untransformed deliveries are represented in that same branch record. A transformed result appends an acceptance referencing its execution and stores only a reversible JSON splice when the content differs and an explicit delivery state when needed. The fork retains the original fact and its delivery. Chat and model projections expose only accepted content; execution queries expose the original fact. Tool schemas and model request diagnostics are execution records, not inherited history.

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

Conversation uses `runs/history` to track admission and settlement, with the Run ID as the record key and the latest record as its current state. All inputs, including a new conversation's initial input, enter the same durable Inbox. Startup settles interrupted Runs and admits remaining unpaused pending input. Plugins recover their own execution records. A model projection supplies a cancelled result for any tool call whose result is absent at the selected history position. It does not mutate the branch or retry an unknown outcome.

## Conversation branches and projections

Transcript stores user, assistant and tool messages as records in the `conversation/message` namespace. Its payload carries typed content-block arrays. Every transcript message belongs to a Run. Tool results carry a single terminal state. Assistant messages carry a required stop reason; optional error diagnostics never determine that reason.

The event stream has one append sequence and a selected leaf. A branch is the path from the root to a history node. `heads()` derives the terminal nodes from those parent links. A selected leaf may be an intermediate node or null.

| Record                                                    | Changes the leaf       | Fork behavior                           |
| --------------------------------------------------------- | ---------------------- | --------------------------------------- |
| History (default), including messages and context splices | Selects the new entry  | Copy selected path                      |
| State (`category: 'state'`, keyed)                        | No                     | Copy latest value per namespace and key |
| Execution (`category: 'execution'`)                       | No                     | Exclude                                 |
| `branch-selection`                                        | Selects its `parentId` | Exclude                                 |

Session metadata belongs to the catalog rather than the log. Record categories express ownership and inheritance, not their physical storage format.

Only history nodes can serve as anchors. Selection checks the expected leaf and writes a durable event when the selected position changes. Replay restores that selection in sequence order. A revision atomically appends the complete edited user message and its attachments at the original message's parent. Branch selection requires an idle session, the expected leaf and an empty pending Inbox. Revision admission persists its own input and target, then cancels any current Run and waits for its cleanup. Delivery rechecks the branch and rejects unrelated pending inputs before committing the replacement. Each path remains available through the same conversation log.

The read projection exposes:

- `timeline`: the selected branch's visible messages and display records, plus applicable run terminations, with stable identities and presentation metadata.
- `entries`: effective model messages paired with their source entry IDs after applying branch replacements. A checkpoint uses its replacement record's ID.
- `selection` and `leafId`: the last delivered model settings and identity of the selected branch. Selection comes from `conversation/message` or `runs/event-delivery`, not from context splice or model request records.
- `run`: the current Task state or the latest settlement on the selected path. A settled attempt with no delivered input is visible only at the history node referenced by its settlement.

Conversation exposes all pending and failed deliveries through the `inputs` field of `harnessConversation.snapshot()`, independently of committed history. A delivery that advances the branch publishes both the committed history and the updated inputs in the same sequenced event. The Inbox records themselves are unchanged.

A context splice record applies one or more ordered replacements to the parent branch's effective model messages as one durable write. A splice can preserve source identities for one-for-one edits. Full history continues to use the original records. A branch-scoped record can carry plugin-owned display descriptors, independently of its domain fields. Each descriptor selects its own content or a source path within the event. Context Management uses this mechanism to display a committed summary without storing it twice. The effective context is updated incrementally as the branch advances and can be read without building the display timeline.

Model requests may record measured input counts, the input budget and the uncalibrated estimate used for usage calibration. Conversation settings store plugin-owned values without advancing the branch. A null value removes a setting.

Each user message retains its original input presentation and origin alongside the accepted model input. The message ID identifies the accepted input independently of the execution that queued it. An input origin can include a plugin and record key to correlate the queued and admitted input with a prior interaction. Model selection is optional. Assistant messages and tool results carry no user input metadata. Transcript validates writes and checks loaded entries on first interpretation. Preparation can
change the model-visible content while the interface keeps the submitted text and
attachment labels. Original bytes for display and editing come from Sessions by content identity, independently of model-visible images. Accepted skill instructions are stored with
the model-visible input, so changing a skill file leaves prior turns intact. Assistant reasoning signatures, tool call
signatures, usage and opaque provider continuation metadata survive round trips
through the log.

## Independent forks

A fork copies one committed path into a new conversation with its own ID, Inbox and execution lane. It preserves entry IDs and timestamps, writes a fresh sequence and checksums, and copies the original uploads referenced by that path. After a fork, both conversations still refer to the same workspace and its live files.

Sessions copies the selected committed history and the latest keyed State values, with referenced uploads. Run, Inbox, background tasks and other Execution records remain in the source. A fork can select a history position inside a tool-call batch; model projection handles missing results without altering history. Tool access, approval mode, durable approval grants and conversation context settings are State. An independent fork inherits the source conversation's own configuration, not its former owner's restrictions; an owned fork remains subject to its ownership tree. A later state change in either conversation does not modify the other. Private history namespaces retain their original instance address.

Sessions journals the destination identity before creating storage, validates the source path and attachment hashes, and publishes the catalog entry only after closing the initialized writer. Startup removes resources still listed in `pendingCleanup`. If catalog acknowledgement fails, restart reads the persisted catalog before deciding which resources to remove.

## Durable inbox

Conversation commits accepted messages as execution records with a stable message ID and mode. Origin metadata identifies user input, agent and plugin messages, and task notifications. It can record the sender Session and Task. Consuming a message commits the model-visible record with the same message ID, so replay can reconstruct pending messages and conversation history together.

A durable pause persists Stop across restarts. The next user message clears the pause in the same acceptance record. Unpaused pending messages can start a new Run after settlement or startup. Cancelling a pending message writes an explicit acknowledgement and leaves its identity available for idempotency checks.

## Export and permanent deletion

Export uses document version 4 and includes conversation metadata and each full
native JSONL string in `log`, plus an `attachments` map of content identities to base64 originals. Selecting a session includes its owned descendants. Export includes provenance and its own log and attachments even after the source session is removed. Active
conversations must be stopped before exporting, so each export is a coherent
snapshot. Sessions encodes the same export for every provider.

Deletion first marks the selected tree as unavailable, drains registered participants, checks storage can be removed safely and closes its writers. Sessions commits catalog removal together with the cleanup journal, releases scoped configurations and instances, then asks the provider to remove history and original uploads. Restart finishes any remaining cleanup. Deleting a workspace
cascades through its conversations while retaining the user's project files.
There is no archive state.

## Extension records

A `LogRecord` supplies the data to append. A committed `SessionEntry` adds sequence, identity and ancestry. Plugin records carry a typed payload under an explicit namespace. Domain namespaces name stable record semantics independently of the active plugin instance; private records use `plugin:<instanceId>`. Display descriptors separately identify their renderer and producer. A branch-scoped record may carry multiple display descriptors in `displays`, each identifying its renderer by plugin ID and kind, with a title and either a presentation payload or an explicit source path. Display metadata leaves the model context unchanged. The source is resolved from the committed event. A display attached to a transcript message follows that message’s Run ID. A standalone display recorded during a Run stores its group in the entry’s `displayGroup`. Forks preserve that group with the display, and standalone displays recorded outside a Run have no Run group. A producer can assign a stable record ID before the durable event is written. Live records use the same renderer and a generic set/append/remove protocol, with independent text channels and a snapshot of active records. The committed display replaces its live counterpart by ID; individual stream chunks are not persisted. Plugin records advance the branch by default. A record with `category: 'state'` or `category: 'execution'` stays outside the branch, carries no display descriptors, and remains queryable by namespace. State requires a stable key. A plugin can list attachment identities in `attachments` to retain original bytes in an export. Deleting a conversation removes all of its records.

## Retry identity

A Run stores the entry ID of its delivered input and the latest raw Assistant entry ID when available. Before delivery, the input entry ID is null. Manual retry restores the original failed Inbox submission in that case. After delivery it continues the selected history without submitting the original input again. Missing attachment content requires user input before resubmission.

File Preview reads stored attachment bytes through the conversation attachment endpoint. Workspace references remain part of the original user text and resolve through File Access when opened.

Tool invocation facts and model-visible messages have separate contracts. Only the tool journal persists settled execution facts; the transcript stores user and assistant messages. Event acknowledgements belong to the same atomic journal record but remain separate from the fact and the model protocol. Version 3 logs use a different encoding and are rejected before modification. Preserve the original Profile directory and use the previous release to inspect or export existing sessions; initialize a new Profile for version 4. There is no in-place conversion or silent deletion.
