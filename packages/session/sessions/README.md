# Sessions

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/sessions` and inject `harnessSessions`. Sessions owns conversation identity, title, workspace, ownership, provenance, branches and deletion. [Conversation](../../conversation/conversation/README.md) owns message delivery and Run projections. To append a branch-owned note using an existing session ID:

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

Read `metadata(id)` for the record, execution scope and log diagnostic from a single catalog generation. Missing sessions return `undefined`. `descendants(ids)` lists records from one directory snapshot, not permission to act on them.

Use `admissionScope(id)` before scheduling background work. Missing, deleting and closing sessions return `undefined`. A storage fault still propagates. The lookup does not reserve a writer.

`create` invokes `session/initialize` before publication. Unclaimed options fail. An initialization key makes retries idempotent. Automatic titles cannot overwrite manual titles. Use `scope(id)` for standing providers and `runScope(id)` for execution. `workingDirectory(id)` uses the startup directory only for an unbound conversation; a missing bound workspace is an error.

`log(id)` supplies record operations; never open a second writer. `inspectLog` exposes committed records. Its reader’s `position` and `historyPosition(id)` share a read-only index for the same revision: leaf, sequence, ancestry and last activity. Do not reuse it across revisions. `pluginRecords` queries one namespace across branches; filter by key or prefix before limiting. `entry` reads a committed record by ID. `appendAt` verifies the expected leaf before branching. See [native storage](../../../docs/session-log.md).

## Derived views

Use `defineProjection` from `@catyugu/mini-harness/session-log`. Select physical order (`log`), selected history (`branch`) or history plus associated operational records (`branch-log`). HistoryIndex supplies branch membership; the driver tracks reducer cursors and source changes. `indexed(position, read)` can query just new namespace entries with `after`. Do not retain a separate log cache.

## Lifetime

Use `harnessSessions.registerResources({ busy, drain })` to settle active work before removal. `export(ids)` returns validated read-only logs and metadata for an idle tree. Deletion seals the tree and waits for every participant. A drain failure leaves the tree visible. Once removal commits, failed cleanup can be retried without restoring the tree. A log diagnostic emits `session/log-fault` for the affected session; `session/changed` reports committed changes.

## Providing persistence

Import `SessionPersistence`, `SessionReader` and `SessionWriter` from `@catyugu/mini-harness/session-store`. Provide `harnessSessionPersistence` synchronously with one application-wide provider. Install the replacement in the Profile, stop the application and patch both entries together before restart. This example assumes the package implements the contract and can read the intended data. Switching providers does not migrate data.

```yaml
- id: session-fs
  disabled: true
- insert:
    - id: my-session-backend
      name: my-session-backend
```

Use `list()` for a consistent membership snapshot and `stat(id)` for one conversation. The provider assigns an opaque generation on `create`; even a reused ID with an identical creation time denotes a new generation. Recheck the owner, workspace and fork source generation at commit. Recheck manual titles when committing `rename`.

Acquire handles with `using`. Each `open` reads a fixed history prefix. Equal `revision` values allow projection reuse only within the same generation. `openWriter(session, validate)` verifies the generation, acquires exclusive access and validates the full prefix before making repairs. Contention is a conflict, not corruption.

Sessions chooses and drains the tree. The provider rechecks generations and descendants at `remove`, hides the whole set atomically and keeps the IDs unavailable until scope cleanup and reclamation finish. `recover` resumes interrupted cleanup. If the commit outcome is unknown, throw `SessionCommitError`: existing writers may settle, but new work must wait for restart. See [Session FS](../session-fs/README.md) for the default implementation.
