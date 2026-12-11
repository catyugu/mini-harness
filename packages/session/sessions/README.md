# Sessions

Sessions owns durable conversation identity, titles, ownership, provenance, branch history, original uploads and deletion. It provides the conversation service used by [Conversation](../../conversation/conversation/README.md), [Tools](../../tools/README.md) and external plugins.

## Public API and usage

Import `mini-harness/sessions` for `Sessions`, `SessionLogPort`, plugin records and the `harnessSessions` declaration. Browser-safe contracts are available from `mini-harness/sessions/identity` and `mini-harness/sessions/display-record`.

A plugin declares `harnessSessions` in its injection list and obtains an existing session ID from its route or tool request. To store a branch-owned note:

```ts
import type { Context } from 'mini-harness/cordis';
import 'mini-harness/sessions';

export async function saveNote(ctx: Context, sessionId: string, text: string) {
  const records = ctx.harnessSessions.records<{ text: string }>(sessionId, {
    pluginId: 'notes',
    instanceId: 'notes',
  });
  return records.append({ text }, { kind: 'note', title: 'Saved note', source: ['data', 'text'] });
}
```

The display-record contract describes generic presentation metadata. Conversation handles grouping and Run attribution. Multiple producers may attach independent presentations to the same durable event. The shared RecordPublisher port allows live updates without a dependency on Conversation. Volatile channels and record updates are owned by Conversation and never persisted as a second copy of a transcript. The owner pair identifies the display contributor. `records().list()` uses the plugin instance's private namespace on the selected branch. For inheritable state, use a stable domain namespace and key with `category: 'state'`. See [fork record semantics](../../../docs/session-log.md#independent-forks). The [Task notes example](../../../docs/examples/task-notes/README.md) shows a complete tool, saved record and browser renderer.

## Responsibilities and contracts

The [public contract](src/records.ts) groups four kinds of operation:

- Catalog and identity: create, list, rename, ownership, workspace association and stable runtime scope keys. A conversation can exist without a workspace.
- History storage: selected leaf, read-only inspection and diagnostics.
- Persistence: append through the log port, retain original uploads by content identity, read stored attachments, and create owner-specific record access.
- Lifetime: availability checks, deletion participants, export and recursive deletion.

`log(id)` returns a record-operation port. The registry retains ownership of the underlying writer and its close/recovery lifecycle; plugins must not open a second writer for the same log. `inspectLog` reads active history or loads an on-demand snapshot. `historyPosition` reads the selected leaf and ancestry from the in-memory index. An unopened history reads as empty without creating storage. Record reads report log failures as unavailable and Sessions publishes the cause in its diagnostics. The log snapshots the supplied record when appending. Readers can share the immutable committed entry, including its nested payload. The `change` notification supplies the committed entry and the previous and current branch leaves after the write succeeds.

`pluginRecords(id, namespace, query?)` reads committed records in a stable domain or private plugin namespace across all branches. A plugin can query a single key or filter by key prefix before applying a limit. `entry(id, entryId)` reads any committed record by ID. `log.appendAt(event, parentId, expectedLeafId)` commits a history node at the given parent, or anchors an Execution record there while preserving the current leaf and heads. It rejects State records and still checks the expected selected leaf. `log.select(leafId, expectedLeafId)` selects a committed position. `log.heads()` lists terminal history nodes. `log.latest()` searches the complete log. Use `SessionRecords.list()` or `log.branch()` to read branch-local state. For a key reused across records, queries return the latest value at its original position. Plugins can append keyed State records with `category: 'state'` or operational records with `category: 'execution'` without changing the branch leaf. The owning plugin interprets the payload and handles recovery.

Execution records may carry explicit display descriptors. Conversation projects them only when their anchor belongs to the selected ancestry and publishes non-leaf display commits to existing subscribers. A multi-step task can anchor its start and settlement at the same original history position even if its work commits a checkpoint. This keeps the real settlement visible when revisiting that position without moving the branch, changing model context or copying execution into a fork. State records cannot carry displays.

`rename` defaults to a manual title. An automatic rename can replace an automatic title and applies the same length limit. Sessions preserves manual titles and rejects renames for conversations being deleted or already removed.

Sessions owns metadata queries, creation, rename, diagnostics, attachments, export and deletion. The `sessions-web` adapter consumes the Sessions service. It adds session routes and registers workspace routes when Workspaces is available.

## Lifecycle and dependencies

The shipped `sessions` entry requires `harnessProfileScopes`, `harnessProfile`, `harnessSessionPersistence` and `harnessState`. Workspaces is optional. `workingDirectory(id)` returns the workspace root, or the application's startup directory for an unbound conversation. A bound conversation whose workspace is unavailable cannot execute. Session scope ancestry follows `ownerId` and then the workspace. Conversation activity uses the latest committed entry’s timestamp with creation time as the lower bound.

`scope(id)` identifies the resource's standing composition; `runScope(id)` is its child identity used for execution contributions and observations. Callers should obtain these keys from Sessions rather than constructing an independent identity for the same conversation.

Plugins contribute session resources through `harnessSessions.registerResources({ busy, drain })`. Sessions seals the selected tree and awaits every participant before committing removal. A participant failure leaves the catalog intact. The owner binds registration to its Fiber and withdraws it only after its resources settle. `drain(ids)` only handles the selected sessions; it joins resource cleanup already in progress. Plugin shutdown is not a Sessions operation. `busy` optionally identifies sessions whose writable log must remain open. Workspace removal uses the same recursive conversation-deletion path. Deletion from a Profile lifecycle callback fails with a conflict before it reserves any conversation.

`create(input?)` creates a fresh conversation. `createInitialized(input, initial)` also commits supplied records and uploads. Both invoke `session/initialize` before publication. The owning plugins consume and validate their initial options. Sessions rejects unclaimed options and commits the resulting records with the snapshot. `fork(origin, input?)` copies the source history path and current State values instead; `input.initial` can supply additional records and uploads. All three use the same creation transaction. Without an explicit title, a fork prefixes its source's current title with `Branch · `, retaining repeated prefixes within the 140-character title limit. The resulting title is independent of the source and protected from automatic renaming. Neither operation interprets plugin payloads or inherits Execution records.

Creation and deletion share a resource transaction queue. Sessions journals the unpublished destination, writes its history and original uploads, and then publishes it in the catalog with its history index ready to read. Recovery removes any destination left in the journal.

Deletion first blocks affected conversations and descendants, then drains participants. It commits catalog removal and a cleanup journal before removing scoped Profile configuration and persisted data. Startup completes a committed cleanup journal. Export refuses busy conversations and includes all branches and original uploads. Neither export nor deletion changes project directories.

Malformed logs are reported through diagnostics and isolated to their conversation. The Cordis `session/log-fault` event carries the affected conversation ID after the diagnostic is recorded. `session/changed` exposes metadata changes and successful log commits. [Session log](../../../docs/session-log.md) is the authoritative reference for record framing, durability, recovery, branch selection and export format.

## Providing persistence

Replace the storage provider in the application Profile before starting it. The base Profile supplies [Session FS](../session-fs/README.md). To use a plugin installed in the Profile, disable `session-fs` and add the plugin at the top level:

```yaml
plugins:
  - id: session-fs
    disabled: true
  - id: my-session-backend
    module: my-session-backend
```

The plugin declares and provides `harnessSessionPersistence` through normal Cordis service injection. Import `SessionPersistence`, `SessionWriter`, and their data types from `mini-harness/sessions/persistence`. Assign one provider to the application Profile and restart the Profile to change providers.

The [persistence contract](src/persistence.ts) is synchronous. Catalog replacement includes the complete cleanup journal. If a catalog commit throws, Sessions rejects new work and catalog changes until a Profile restart reloads the persisted catalog. Existing work can stop and settle through its open writer. A successful append confirms durability before Sessions advances the branch and publishes its commit. On an append error, Sessions closes the writer and recovers from the persisted history before accepting another write. A provider passes recovered entries to the supplied validator before applying any repairs. Indexed reads use record sequence numbers. The provider owns only catalog and history persistence. Sessions stores original uploads as native files named by SHA-256, verifies their content identity, and removes them through the same cleanup journal. `attachmentDirectory(id)` exposes the current absolute upload directory. Public attachment reads require a committed reference. Scoped File Access and Process providers must be able to access these native paths.

## Implementation and testing

[registry.ts](src/registry.ts) owns catalog access, diagnostics, writer lifetime and deletion. [history.ts](src/history.ts) validates entries and owns branch and record indexes. Inactive sessions retain indexes while reading payloads on demand.

[History tests](tests/log.test.ts) cover branches and immutable records. [Registry tests](tests/registry.test.ts) exercise commit failure and deletion recovery. An [application test](../../../test/system/session-persistence.test.ts) runs the Web Profile with in-memory history and filesystem-backed uploads.

## Derived read models

`mini-harness/sessions/projection` exports `defineProjection` for plugin-owned reducers. Its source selects physical log order (`log`), the selected history path (`branch`), or history plus operational records attached to that path (`branch-log`). The driver owns append cursors, branch ancestry, replay after a branch switch and cache lifetime; plugins own initial state, record interpretation and the projected view. `branchEntries` shares selected-path membership for transactional checks without repeated history scans.

The returned reader also adapts the native namespace index through `indexed(position, read)`. `SessionHistoryPosition` supplies the stable source identity, selected leaf and append sequence. The callback receives the previous sequence and reads `pluginRecords` with `after`, which filters index addresses before reading payloads. This keeps catalog projections incremental without loading transcript history. Reopening or recovering storage replaces the position identity and rebuilds its projection. If a reducer or view throws, the driver discards that source's partial cache and rethrows; the next read rebuilds from records. Projection caches contain derived state only; the Session Log remains authoritative.

Read-only history and active writers share Sessions' existing bounded history cache. Repeated inspection preserves the reader identity without opening a writer. Writer acquisition, storage recovery or cache eviction replaces that identity; plugins do not keep an independent history traversal cache.

An optional `SessionInitialization.key` makes atomic initialization repeatable. Sessions derives the identity and serializes publication, so concurrent retries and restarts return the already published Session with no duplicate initial records or initialization effects. The key adds no secondary catalog state or history scan. An optional pure `initial.validate(session)` callback checks a new identity before writing or publishing anything. Sessions skips that callback when the initialization key has already been published, so an acknowledged operation remains idempotent even after its admission prerequisites change.
