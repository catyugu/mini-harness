# File Preview

Previews and downloads workspace files and conversation attachments. It owns preview rendering, media dialogs and their browser resources. File Access owns workspace reads, Sessions owns stored attachment bytes, and UI Layout owns workspace tabs.

## Activation and public API

The [web Profile](../../../profiles/web.yml) enables `mini-harness/plugins/file-preview` as `file-preview`. It has no configuration. The server injects Routes, Workspaces, Profile Scopes and File Access; the browser injects `miniTabs`, `miniSlots` and `miniProjections`, with file-tree navigation used when available. When the Prompt service is active, File Preview contributes guidance for linking to workspace files in assistant replies.

Browser plugins import [`mini-harness/file-preview`](src/browser/api.ts) and inject `miniFilePreview`. `open(resource, placement)` takes a typed `PreviewResource` and either `sidebar` or `dialog`:

| Resource     | Identity and content owner                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `workspace`  | Workspace ID and relative path, read through the selected File Access provider.                                     |
| `attachment` | Workspace ID, original session ID and stored attachment ID, with a name and MIME type. Sessions supplies the bytes. |
| `memory`     | Workspace ID, caller-selected stable key, base64 data, name, MIME type and an abort signal owned by the caller.     |

Inside a browser plugin with a workspace ID, a text file can be opened with:

```ts
ctx.miniFilePreview.open({ kind: 'workspace', workspaceId, path: 'README.md' }, 'sidebar');
```

Use `attachmentPlacement(name, mimeType)` to choose the default placement: supported image and video media use a dialog, and other content uses the sidebar. The dialog toolbar includes Download. Content without a media preview displays a status message.

## Reads and presentation

The [server routes](src/server/setup.ts) expose `GET /api/workspaces/:id/files/preview` and `/files/download` with a `path` query parameter. They resolve the registered workspace and configured File Access provider before reading. Stored attachments continue to use the Sessions attachment route and retain their original session identity across navigation.

Sidebar tabs use the resource name; the preview toolbar shows the workspace-relative path for files and the resource name for attachments and memory resources.

Text previews are bounded, decoded as UTF-8 and marked when truncated. The Markdown toolbar switches between the sanitized rendered view and source. Copy and Download read the original file when clicked, with a 16 MiB limit for workspace files. Copy is available for UTF-8 text and works in either Markdown mode. Images and videos use recognized media types. Unsupported binary content can be downloaded. See [`shared/content.ts`](src/shared/content.ts) for supported formats and byte limits, and [`source.tsx`](src/browser/source.tsx) for display-line limits.

Rendered document links use the preview container's navigation. Relative paths resolve against the source workspace file, and paths beginning with `/` resolve from the workspace root. External URLs keep their normal browser behavior. Attachments and memory resources have no relative file base. Local file destinations open through the existing preview or directory browser. Document anchors are not supported: fragment-only links display a notice, and links to other files ignore the fragment.

## View lifetime and failures

A sidebar resource is keyed within its workspace. Workspace file previews use the [canonical workspace path](../../workspaces/README.md#file-views) for both identity and resource data. Reopening an equivalent path selects the existing tab. Canonical workspace paths and stored attachment identities restore across reloads; preview contents are fetched when displayed. Memory resources last for the caller’s browser lifetime. Workspace previews refresh on the shared file invalidation projection, tab activation, window focus and explicit refresh; external processes do not provide a continuous filesystem-watch guarantee.

Only one media dialog is active per preview plugin. Opening another or changing workspaces closes it. Copy and Download follow the view lifetime and continue during a preview refresh. Closing a view cancels its requests and revokes media object URLs. Aborting a `memory` resource's caller signal also closes its tab or dialog; persistent attachments remain Sessions-owned and are not deleted by closing their preview.

Read failures and unsupported media are presented in the view. Source content is rendered as text, and Markdown uses the shared sanitized renderer. This package provides read-only inspection, not a file editor.

## Verification

[File-view tests](../../../test/browser/files.spec.ts) cover workspace previews, copying, downloads, refresh and responsive panels. [Conversation tests](../../../test/browser/conversation.spec.ts) cover media attachments; [message-action tests](../../../test/browser/message-actions.spec.ts) exercise attachment identity and draft lifetime.

See [Files](../files/README.md) for browsing and editing, [Git Diff](../../git-diff/README.md) for repository changes, and [frontend composition](../../../docs/subsystems/frontend.md).
