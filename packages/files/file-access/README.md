# File Access

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/file-access` and inject `harnessFileAccess`. The base `file-access` Entry provides Node-compatible operations using the Host's permissions. Resolve the provider in the prepared scope, not when advertising a tool.

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { fileView } from '@catyugu/mini-harness/file-access';

export async function readProjectFile(ctx: Context, canonicalRoot: string, path: string) {
  const files = fileView(ctx.harnessFileAccess, canonicalRoot);
  return files.readFile(path);
}
```

## A base directory is not a sandbox

`fileView` resolves relative paths from its root and accepts absolute paths. Symbolic links and junctions can point outside it; regular hard-linked files are accepted. Directory enumeration skips links. `FileTypeError.kind` distinguishes directories, non-directory components and unsupported special files. `resolvePath` permits missing paths; read or inspect the target to check existence. See [security](../../../SECURITY.md).

Use `explicitFileReader` for streamed reads and listings. `chunks` closes on completion or abort. The caller supplies byte limits and cancellation. Create parents with `mkdir`. In `writeFile(path, content, create, signal)`, pass false for an existing file only. Writes sync a temporary file, recheck the target and publish atomically; a conflicting creation is not overwritten.

Replace `FileAccessPort` through [scoped providers](../../../docs/scoped-providers.md). [Files](../files/README.md) and [File Preview](../file-preview/README.md) own their content and presentation limits.
