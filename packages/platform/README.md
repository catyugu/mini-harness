# Platform

English | [中文](README.zh.md)

`@catyugu/mini-harness/platform` exposes the `Paths` contract and `harnessState.paths`. Its subpaths supply OS and filesystem operations, not an activation entry or central plugin API. Storage formats and policy belong to the consumer.

## Choose a subpath

- `platform/paths`: `getPaths` resolves Home and cwd. `ensurePaths` creates only Home. `containsPath` checks lexical containment, not symlink confinement.
- `platform/json`: `readJson` clones its fallback only for missing files. Validate parsed data. `writeAtomic` and `writeJson` sync and rename a private temporary file; they do not lock domains or transact across files.
- `platform/errors`: `DomainError` carries an operational code and a client-safe message. Boundary owners choose the transport or view representation.
- `platform/wait`: `waitFor` cancels a caller’s wait, not the owner’s settlement.
- `platform/modules`: resolve ESM addresses and register `contributeFrontend(ctx, platform, module)` for the current activation without importing the frontend. Its Loader entry anchors configuration and module resolution.
- `platform/config` exposes public field schemas through `configurationFields`. Settings derives the editable subset from `x-editable`.
- `platform/yaml` provides `writableNode` for independent edits to aliases in credential and Profile documents.

`MINI_HARNESS_HOME` overrides `~/.mini-harness`. [Workspaces](../workspaces/README.md) owns canonical identity, [Sessions](../session/sessions/README.md) owns recovery and [File access](../files/file-access/README.md) supplies a rooted view. Use [Process](../system/process/README.md) to own child processes.

`platform/lease` uses the existing Koffi dependency to lock a persistent private sidecar with `flock` on Unix and `LockFileEx` on Windows. `tryLease` never waits; dispose its handle or let process exit release the kernel lock. `acquireLease` waits asynchronously with a deadline and optional cancellation. Use `withLease` only for short synchronous changes; it stops retrying after 40 ms. Never replace a live sidecar, hold a document lease across network requests or infer ownership from the file’s presence.
