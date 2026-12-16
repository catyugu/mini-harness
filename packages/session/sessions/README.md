# Sessions

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/sessions` and inject `harnessSessions`. Sessions owns conversation identity, title, workspace, ownership, provenance, branches, uploads and deletion. [Conversation](../../conversation/conversation/README.md) owns message delivery and Run projections. To append a branch-owned note using an existing session ID:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import '@catyugu/mini-harness/sessions';

export async function saveNote(ctx: Context, sessionId: string, text: string) {
  const records = ctx.harnessSessions.records<{ text: string }>(sessionId, {
    pluginId: 'notes',
    instanceId: 'notes',
  });
  return records.append({ text }, { kind: 'note', title: 'Saved note', source: ['data', 'text'] });
}
```

## Identity and storage

`create` and `createInitialized` invoke `session/initialize` before publication. Unclaimed options fail. An initialization key makes retries idempotent. Automatic titles cannot overwrite manual titles. Use `scope(id)` for standing providers and `runScope(id)` for execution. `workingDirectory(id)` uses the startup directory only for an unbound conversation; a missing bound workspace is an error.

`log(id)` supplies record operations; never open a second writer. `inspectLog` and `historyPosition` provide read-only access. `pluginRecords` queries one namespace across branches; filter by key or prefix before limiting. `entry` reads a committed record by ID. `appendAt` verifies the expected leaf before branching. See [native storage](../../../docs/session-log.md).

## Derived views

Use `defineProjection` from `@catyugu/mini-harness/sessions/projection`. Select physical order (`log`), selected history (`branch`) or history plus associated operational records (`branch-log`). The driver tracks ancestry, cursors and source changes. `indexed(position, read)` can query just new namespace entries with `after`. Do not retain a separate log cache.

## Lifetime

Register resources with `harnessSessions.registerResources({ busy, drain })`. Keep registration alive until the resources settle. Export requires an idle tree. Deletion seals the tree, waits for participants and commits catalog removal with a cleanup journal. Participant failure preserves the catalog. A log diagnostic emits `session/log-fault` for the affected session; `session/changed` reports committed changes.

## Providing persistence

Import `SessionPersistence` and `SessionWriter` from `@catyugu/mini-harness/sessions/persistence`. Provide `harnessSessionPersistence` synchronously with one application-wide provider. Install the replacement in the Profile, stop the application and patch both entries together before restart. This example assumes the package implements the contract and can read the intended data. There is no storage migration.

```yaml
- id: session-fs
  disabled: true
- insert:
    - id: my-session-backend
      name: my-session-backend
```

Catalog replacement must include the cleanup journal. A failed commit blocks new work and catalog edits until restart reloads storage. Existing work can still settle through its writer. [Session FS](../session-fs/README.md) is the default.

Implement `withCatalog` as a synchronous transaction over the latest catalog, including the cleanup journal. Only commit inside that transaction. `reserve(ids)` returns a `SessionReservation` only if it immediately obtains the full set. The reservation alone can `createHistory`, `checkRemoval` or `remove` for those IDs. It stays live through publication or cleanup, not just through the catalog edit. It rejects other IDs and all operations after disposal. `openWriter(session, validate)` acquires the sole writer lease, checks the published creation timestamp and validates the history before repair. Closing releases the lease. `readHistory` indexes the complete prefix without changing files; `historyChanged` invalidates old read indexes. Scope cleanup must settle before removing a pending journal entry. A busy writer is a conflict, not a corrupt log.
