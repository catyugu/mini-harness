# Platform

Platform contains small operating-system and filesystem mechanisms shared by the native packages. Consumers own the domain policy and persistence format built on those mechanisms. This package is a private workspace library: it has no activation entry, plugin configuration or public root SDK export.

## Internal contracts

| Module                                 | Contract and use                                                                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [index.ts](src/index.ts)               | The `Paths` data contract and `harnessState.paths` declaration. [Host](../app/host/README.md) supplies the service.                                                                                                             |
| [paths.ts](src/paths.ts)               | `getPaths` resolves home and cwd; `ensurePaths` creates only the private home directory. Domain storage paths belong to their providers. `containsPath` is a lexical containment check, not a filesystem confinement guarantee. |
| [json.ts](src/json.ts)                 | `readJson` returns a clone of the fallback only when a file is absent. Malformed JSON and other read failures propagate. `writeAtomic` and `writeJson` write a private temporary file, sync it and rename it into place.        |
| [errors.ts](src/errors.ts)             | `DomainError` carries an operational error code and a client-suitable message. Boundary owners translate it to their transport or UI representation.                                                                            |
| [local-secret.ts](src/local-secret.ts) | `readLocalSecret` and `writeLocalSecret` read and write a private JSON file; the caller owns the storage policy.                                                                                                                |
| [wait.ts](src/wait.ts)                 | `waitFor` cancels a caller's wait when its signal aborts while allowing the owner of the underlying operation to finish settlement.                                                                                             |

The Node-only `modules` export resolves ordinary ESM module addresses. Its `contributeFrontend(ctx, platform, module)` function contributes a runtime selection for the caller's activation, without importing the frontend code or requiring the destination runtime to exist. The declaring Loader Entry supplies the companion's configuration identity and module-resolution parent.

For example, an internal persistence owner uses `writeJson` after validating its domain record. It must not treat `readJson<T>` as a validator: the generic type describes the caller's expected data, and parsed data still needs the owner's validation.

## Ownership and limitations

The default application directory is `~/.mini-harness`; `MINI_HARNESS_HOME` changes it. The launcher supplies only home and cwd. [Workspaces](../workspaces/README.md) owns canonical workspace identities, and [Sessions](../session/sessions/README.md) owns conversation storage and recovery.

Atomic file replacement does not provide a multi-file transaction, a domain lock or session-log durability. Those guarantees belong to the caller. Native filesystem access has the host process's permissions; consumers that accept relative file paths use [File Access](../files/file-access/README.md) for a base-directory view. Process creation and lifetime belong to [Process](../system/process/README.md).

## Testing

These mechanisms are exercised through their consumers: [Profile tests](../../test/system/profiles.test.ts), [workspace API tests](../../test/system/workspace-api.test.ts), [file-policy tests](../files/files/tests/policy.test.ts), and [process tests](../system/process/tests/execution.test.ts). Use the [development guide](../../docs/development.md) for focused checks and installed-package verification.
