# Sessions

Sessions owns durable conversation identity, titles, ancestry, branch history, original uploads and deletion. It provides the persistence contract used by [Conversation Execution](../conversation-execution/README.md), [Tools](../tools/README.md) and external plugins.

## Public API and usage

Import `mini-harness/sessions` for `SessionStore`, `SessionLogPort`, plugin records and the `harnessSessions` declaration. Browser-safe contracts are available from `mini-harness/sessions/identity` and `mini-harness/sessions/display-record`.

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

The display-record contract describes generic presentation metadata. Conversation Execution handles grouping and Run attribution. Multiple producers may attach independent presentations to the same durable event. The shared RecordPublisher port allows live updates without a dependency on Conversation Execution. Volatile channels and record updates are owned by Conversation Execution and never persisted as a second copy of a transcript. The owner pair identifies the display contributor. `records().list()` uses the plugin instance's private namespace on the selected branch. The [Task notes example](../../docs/examples/task-notes/README.md) shows a complete tool, saved record and browser renderer.

## Responsibilities and contracts

The [public contract](src/records.ts) groups four kinds of operation:

- Catalog and identity: create, list, rename, ancestry, workspace association and stable runtime scope keys. A conversation can exist without a workspace.
- History storage: selected leaf, read-only inspection and diagnostics.
- Persistence: append through the log port, retain original uploads by content identity, read stored attachments, and create owner-specific record access.
- Lifetime: availability checks, deletion participants, export and recursive deletion.

`log(id)` returns a record-operation port. The registry retains ownership of the underlying writer and its close/recovery lifecycle; plugins must not open a second writer for the same log. `inspectLog` reads the current writer or opens a temporary reader. An unopened log reads as empty without creating a file. Record reads report log failures as unavailable and Sessions publishes the cause in its diagnostics. The log snapshots the supplied record when appending or forking. Readers can share the immutable committed entry, including its nested payload. The `change` notification supplies the committed entry and the previous and current branch leaves after the write succeeds.

`pluginRecords(id, namespace, query?)` reads committed records in a stable domain or private plugin namespace across all branches. A plugin can query a single key or filter by key prefix before applying a limit. `entry(id, entryId)` reads any committed record by ID. `log.fork(event, parentId, expectedLeafId)` atomically commits a branch record to a selected parent. For a key reused across records, queries return the latest value at its original position. Plugins can append session-scoped records using `scope: 'session'` to keep the branch leaf unchanged. The owning plugin interprets the payload and handles recovery.

`rename` defaults to a manual title. An automatic rename can replace an automatic title and applies the same length limit. Sessions preserves manual titles and rejects renames for conversations being deleted or already removed.

Session HTTP routes are available when Transport routing is present. Sessions owns metadata queries, creation, rename, diagnostics, attachments, export and deletion. Workspace routes bind while the Workspaces service is available.

## Lifecycle and dependencies

The shipped `sessions` entry requires Profile scopes, Profile configuration and application paths. Workspaces is optional: bound conversations derive their root from that provider, while unbound conversations remain valid. Session scope ancestry follows parent sessions, then the workspace where present. The persistent storage path is derived from conversation identity, not whichever directory a caller currently selects.

`scope(id)` identifies the resource's standing composition; `runScope(id)` is its child identity used for execution contributions and observations. Callers should obtain these keys from Sessions rather than constructing an independent identity for the same conversation.

`waitForUser(id, signal)` marks a conversation as waiting for user interaction and returns an idempotent release function. Release it when the interaction settles (for example, in a `finally` block). Aborting the operation's signal also releases the wait. Concurrent waits are independent; `waitingForUser(id)` remains true until the last wait ends. This is transient conversation state, independent of Run execution, and is cleared on conversation deletion or Sessions disposal. Plugins still own their interactions and cancellation. The existing session change notification publishes transitions; the state is not persisted.

Providers register `beforeDelete` participants to quiesce their work before removal. Workspace removal uses the same recursive conversation-deletion path.

Deletion first blocks affected conversations and descendants, then drains participants. It commits catalog removal and a cleanup journal before removing scoped Profile configuration and managed files. Startup completes a committed cleanup journal. Export refuses busy conversations and includes all branches and original uploads. Neither export nor deletion changes project directories.

Malformed logs are reported through diagnostics and isolated to their conversation. [Session log](../../docs/session-log.md) is the authoritative reference for record framing, durability, recovery, branch selection and export format.

## Implementation and testing

[registry.ts](src/registry.ts) owns access, writer caching and deletion. [log.ts](src/log.ts) owns durable framing and validates record envelopes; [storage.ts](src/storage.ts) owns managed log and attachment paths.

[Log tests](tests/log.test.ts) cover branches, durable input and corruption. [Registry tests](tests/registry.test.ts) cover deletion recovery, catalog validation and exports. See [session coordination](../../docs/subsystems/sessions.md) for how Conversation Execution and the browser consume this owner.
