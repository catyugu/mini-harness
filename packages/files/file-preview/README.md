# File Preview

English | [中文](README.zh.md)

The Web Entry `file-preview` enables read-only preview and download. In a browser plugin, import the `FilePreviewPort` type from `@catyugu/mini-harness/file-preview/client` and inject `miniFilePreview`. `target(resource, owner?)` describes where `open(resource, owner?)` will present a resource:

```ts
ctx.miniFilePreview.open({ kind: 'workspace', workspaceId, path: 'README.md' });
```

- `workspace` uses a workspace ID, optional session ID and relative path. A session-scoped preview uses that same session for navigation, reading and downloading; its tab is not restored as an unscoped tab. The [Workspace](../../workspaces/workspaces/README.md) selects File Access. Reopening the same canonical path selects its existing tab.
- `remote` uses an authorized download path and file metadata supplied by the resource owner. Media opens in a viewer; other attachments use a tab or dialog. Closing the preview does not delete bytes owned by [Attachments](../../attachments/attachments/README.md).
- `memory` uses caller-owned data, a stable key and an abort signal. Aborting closes the tab or dialog. Distinct caller lifetimes never share data.

The browser implementation is published separately from the Host code at `@catyugu/mini-harness/client-file-preview/frontend/browser`. Only the Web entry contributes it. Directory links use an optional file tree; disabling or replacing either provider does not replace the other.

## Reading and navigation

Text previews mark truncation. Markdown switches between sanitized rendering and source. Copy and Download read the original on demand, up to 16 MiB for workspace files. Unsupported binary data can be downloaded. Relative links resolve from the source file and `/` from the workspace root. Attachments and memory resources have no relative base. Fragment-only links show a notice; cross-file fragments are ignored.

Views share reads. Closing a view releases its media URLs and subscriptions; the last consumer cancels the read. Workspace files refresh on invalidation, tab activation, focus or manual refresh. Only one preview dialog is active at a time. Switching workspaces closes it.
