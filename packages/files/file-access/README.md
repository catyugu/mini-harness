# File Access

File Access supplies filesystem operations to plugins. It offers both native Node access and a directory view for paths supplied to a feature. Workspace policy, content limits and user-facing tools belong to the consuming package.

## Public API and usage

Import `@catyugu/mini-harness/file-access` for `FileAccessPort`, `FileView`, `FileReader`, `fileView`, `explicitFileReader`, `FileTypeError` and the `harnessFileAccess` service declaration. Declare `harnessFileAccess` as an injected dependency:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { fileView } from '@catyugu/mini-harness/file-access';

export async function readProjectFile(ctx: Context, canonicalRoot: string, path: string) {
  const files = fileView(ctx.harnessFileAccess, canonicalRoot);
  return files.readFile(path);
}
```

`fileView(provider, root)` returns a view over the provider with `root` as its base directory. Relative paths resolve against the base directory and directory listing defaults to it; absolute paths are accepted anywhere else. Validation happens when the view performs an operation.

The [API](src/index.ts) supports file reads, binary or text writes, streaming chunks, recursive directory creation, metadata, sorted directory entries and path checks. `writeFile(path, content, create, signal)` can create a missing file when `create` is true; use false when an existing file is required. Create parent directories explicitly with `mkdir`.

## Filesystem behavior

The view resolves each path and checks its type; it applies no workspace confinement. It follows symbolic links and junctions to any target and accepts regular hard-linked files. Directory enumeration skips links to avoid recursion cycles. Special files are not supported. `FileTypeError.kind` distinguishes a directory, a non-directory path component and an unsupported file type. Ordinary filesystem failures propagate.

Writes prepare and sync a temporary file, recheck the destination, then publish it atomically. A failed, aborted or superseded write removes its temporary file and preserves the existing destination. Existing-file replacement checks for an intervening filesystem change; creation does not overwrite a concurrently created file.

`chunks` reads until EOF and closes its handle when iteration ends or aborts. The view itself imposes no workspace-preview byte limit. Callers must choose appropriate read limits and pass cancellation signals for long operations. `validatePath` checks the resolved location, permitting missing targets; use `access`, `stat` or a read when the target's existence or type matters.

`harnessFileAccess` exposes the Node-compatible filesystem operations used by both interfaces, with the host process's permissions in the default implementation. `explicitFileReader(provider, cwd)` uses those operations for streamed reads and directory listings. It resolves relative paths from `cwd` and accepts absolute paths. The view is a consumer-selected interface that adds a base directory; it is not a sandbox for trusted plugin code. See [SECURITY.md](../../../SECURITY.md).

## Activation and extension

The base Profile activates `@catyugu/mini-harness/plugins/file-access` as `file-access`. The shipped provider has no Config schema and owns no workspace registry. Other providers implement only the underlying operations in `FileAccessPort`, not the directory view, and replace `harnessFileAccess` through native [scoped composition](../../../docs/scoped-providers.md). Consumers should resolve the service in the request's prepared scope.

[Files](../files/README.md), [File Preview](../file-preview/README.md) and [Git Diff](../../git-diff/README.md) apply their own content policy and presentation. The current Workspace provider's `harnessWorkspaces.files` method selects the scoped File Access provider.

## Testing

[View tests](tests/view.test.ts) exercise failed atomic writes, binary data, streaming beyond preview limits and absolute paths outside the base directory. [File-policy tests](../files/tests/policy.test.ts) exercise the native read path and the view through the tools. [Workspace API tests](../../../test/system/workspace-api.test.ts) exercise root identity and scope selection. Implementation details live in [view.ts](src/view.ts).
