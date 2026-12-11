# File Preview

Previews and downloads workspace files and conversation attachments. It owns preview rendering, media dialogs and their browser resources. File Access owns workspace reads, Sessions owns stored attachment bytes, and UI Layout owns workspace tabs.

## Activation and public API

The [web Profile](../../../profiles/web.yml) enables `mini-harness/plugins/file-preview` as `file-preview`. It has no configuration. The server injects Routes, Workspaces, Profile Scopes and File Access; the browser injects `miniTabs`, `miniSlots`, `miniProjections`, `miniSessions`, `miniMarkdown` and `miniWorkspaces`, with file-tree navigation used when available. When the Prompt service is active, File Preview contributes guidance for linking to workspace files in assistant replies.

Browser plugins import [`mini-harness/file-preview`](src/shared/preview.ts) and inject `miniFilePreview`. File Preview owns this contract and its implementation; Workspaces only owns workspace identity and path rules. `open(resource, owner?)` takes a typed resource and an optional workspace for its tab:

| Resource     | Identity and content owner                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `workspace`  | Workspace ID and relative path, read through the selected File Access provider.                                                      |
| `attachment` | Session ID and attachment ID, original name and MIME type.                                                                           |
| `memory`     | Caller-owned abort signal plus stable key, base64 data, name and MIME type. Keys for different caller lifetimes never share content. |

Inside a browser plugin with a workspace ID, a text file can be opened with:

```ts
ctx.miniFilePreview.open({ kind: 'workspace', workspaceId, path: 'README.md' });
```

File Preview selects the presentation: workspace files open in tabs, media attachments in the media viewer, and other attachments in the explicitly supplied owner's workspace tab or a standard dialog when no owner is supplied. The service's `target(resource, owner?)` describes that decision for accessible controls; consumers do not import the preview implementation.

## Reads and presentation

The [server routes](src/server/setup.ts) expose `GET /api/workspaces/:id/files/preview` and `/files/download` with a `path` query parameter. They resolve the registered workspace and configured File Access provider before reading. Stored attachments continue to use the Sessions attachment route and retain their original session identity across navigation.

Sidebar tabs use the resource name; the preview toolbar shows the workspace-relative path for files and the resource name for attachments and memory resources.

Text previews are bounded, decoded as UTF-8 and marked when truncated. The Markdown toolbar switches between the shared declarative `miniMarkdown.View` and source; source lines can wrap. Copy and Download read the original file when clicked, with a 16 MiB limit for workspace files. Copy is available for UTF-8 text and works in either Markdown mode. Images and videos use recognized media types. Unsupported binary content can be downloaded. See [`shared/content.ts`](src/shared/content.ts) for supported formats and byte limits, and [`source.tsx`](../../client/file-preview/src/browser/source.tsx) for display-line limits.

Rendered document links use the preview container's navigation. Relative paths resolve against the source workspace file, and paths beginning with `/` resolve from the workspace root. External URLs keep their normal browser behavior. Attachments and memory resources have no relative file base. Local file destinations open through the existing preview or directory browser. Document anchors are not supported: fragment-only links display a notice, and links to other files ignore the fragment.

## Document and Office contributions

Import `mini-harness/file-preview/views`. The `sidebar.document.preview` factory owns the document and Office positions and is also used by native tabs and non-media dialogs. It receives a typed resource, active state, optional pane identity and the actual enclosing RightTab record when used in a tab. Resource acquisition happens after commit and follows changes to the owner descriptor without rebuilding the binding.

| Slot                                              | Kind   | Owner and selection                                                                                                           |
| ------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `sidebar.right.tab.document`                      | Keyed  | `DocumentBodyOwner`; the selected live renderer's registered key. Metadata supplies supported suffixes and a localized title. |
| `sidebar.right.tab.document.action`               | Keyed  | The same document owner, renderer key and content revision; controls precede refresh.                                         |
| `sidebar.right.tab.document.actions`              | List   | Workspace resource, workspace ID, absolute host path and enclosing document/record context; after native file controls.       |
| `sidebar.right.tab.document.unpreviewable`        | List   | The same path owner; shown in the native unsupported-content fallback.                                                        |
| `sidebar.right.tab.document.office.native`        | Single | `OfficeNativeOwner`, offered for DOCX, XLSX and PPTX.                                                                         |
| `sidebar.right.tab.document.office.native.action` | Single | The document owner for DOCX/XLSX/PPTX, independently of native body availability or failure.                                  |
| `sidebar.right.tab.document.office.spreadsheet`   | Keyed  | `DocumentBodyOwner`, key `office`, for XLS/XLSX/ODS fallback.                                                                 |
| `sidebar.right.tab.document.office.pdf`           | Keyed  | `OfficePdfOwner`, key `office`, with actual `application/pdf` bytes from optional conversion or an original PDF.              |

All positions are session-maybe: registered workspace previews also work before a session exists. A session occurrence retains its actual scope. Actions requiring an absolute host path appear only for workspace resources; the contributor must verify a native Host mapping itself.

Renderer metadata belongs to its existing Slot contribution, with no separate registry. For example, a key `example.archive-inspector` can declare `extensions: ['tar.gz', 'tgz']` and a localized `title`. Matching ignores suffix case and an optional leading dot, orders candidates by Slot priority and then longest matching compound suffix, and uses the existing outlet order for ties. The Document viewer control exposes independent alternatives and the native fallback. Removing a chosen contribution selects the next available match or native fallback; restoring it restores that occurrence's explicit preference. The body and its toolbar always receive the same selected `rendererId` and `revision`.

`DocumentBodyOwner` carries the immutable content revision, original resource/address, active state, wrap preference and scrollport ref. Document byte content uses `Uint8Array`; the transport's base64 representation stays inside File Preview. `readOriginal(signal, resource?)` reads original bytes, retains the caller's cancellation and automatically records a dependency. It never reads converted PDF content. `addResource`/`setResources` let a renderer describe additional resources; matching file invalidations refresh the owning preview. `reload()` refreshes that occurrence's shared resource. A renderer with its own scrollport supplies its element through `scrollportRef`; the owner retains the scroll position when presentation changes.

The optional `tab` is the actual RightTabs context: record ID and type, resource key/data, workspace, navigation revision, record signal, active/visible state, sidebar geometry and record operations. Native title contributions receive the same record directly from Layout. Document bodies, renderer/native actions and path actions retain that record context. Preview binds the record's refresh command to its current source lease. A dialog has no fabricated tab context. The content revision's signal ends on source reload, target/navigation replacement, renderer replacement or view disposal; it is distinct from `tab.recordSignal`. Reopening a memory resource with the same key and a new immutable payload updates its existing tab and retires reads of the previous payload.

No Office engine is bundled. A native contribution may render the original resource, then call `onNativeUnavailable()` from an event or failure callback. That failure belongs only to its current content revision and admitted native contribution; stale callbacks and withdrawn contributions cannot replace the current view. Missing or failed native rendering selects the format-specific fallback. Native controls remain independently available, including when only `native.action` is registered.

An optional `miniOfficeConversion.convert(source, signal)` capability supplies actual PDF bytes and the literal `application/pdf` content type. It may use a conversion backend or a caller-provided PDF export. Its request signal owns the artifact's resource lifetime; source revision changes, consumer disposal and converter withdrawal cancel the lease, and late results cannot replace a newer revision. The PDF presentation receives these converted bytes while `resourceAddress` and `readOriginal` continue to identify the original Office file. An ordinary PDF bypasses conversion and loads its own bytes. Missing conversion presents the unavailable state; conversion failure presents its error. The spreadsheet position receives the original document owner and reads workbook bytes through `readOriginal`. Neither presentation registers another document selector. Copy/Download continue to use original file bytes.

The [file-view example](../../../docs/examples/file-views/README.md) supplies native, spreadsheet/PDF and independently named document presentations, reads original bytes and resolves valid PDF exports through the optional conversion capability. It exercises compound suffixes, withdrawal/restoration, cancelled late results and real record navigation. It is compiled against the installed public declarations and exercised by the existing file-view browser suite.

File navigation remains optional. The browser package imports only the public Files factory types, not the Files implementation, and does not inject the `miniFileTree` service. Its availability is observed; removing Files unmounts the navigator/toggle while keeping valid document content. Workspace records supply absolute paths and never come from the globally selected conversation.

## View lifetime and failures

A sidebar resource is keyed within its workspace. Workspace file previews use the [canonical workspace path](../../workspaces/README.md#file-views) for both identity and resource data. Reopening an equivalent path selects the existing tab. Canonical workspace paths and stored attachment identities restore across reloads; preview contents are fetched when displayed. Memory resources last for the caller’s browser lifetime. Workspace previews refresh on the shared file invalidation projection, tab activation, window focus and explicit refresh; external processes do not provide a continuous filesystem-watch guarantee.

The feature's [resource provider](../../client/ui-runtime/README.md#shared-resource-reads) shares content reads by canonical identity across tabs and dialogs. Attachment bytes are acquired from Client Sessions, so previews and history images share the same underlying read. Each view owns a consumer lease; closing it releases its subscriptions and media object URLs, while another consumer keeps shared work alive. The last release cancels the load, and unloading the provider waits for pending cleanup. The provider owns file invalidation and focus listeners once for all views.

Only one preview dialog is active per preview plugin. Opening another or changing workspaces closes it. Copy and Download follow the view lifetime and continue during a preview refresh. Aborting a `memory` resource's caller signal also closes its tab or dialog; persistent attachments remain Sessions-owned and are not deleted by closing their preview.

Read failures and unsupported media are presented in the view. Source content is rendered as text, and Markdown uses the shared sanitized renderer. This package provides read-only inspection, not a file editor.

## Verification

[File-view tests](../../../test/browser/files.spec.ts) cover workspace previews, copying, downloads, refresh and responsive panels. [Conversation tests](../../../test/browser/conversation.spec.ts) cover media attachments; [message-action tests](../../../test/browser/message-actions.spec.ts) exercise attachment identity and draft lifetime.

See [Files](../files/README.md) for browsing and editing, [Git Diff](../../git-diff/README.md) for repository changes, and [frontend composition](../../../docs/subsystems/frontend.md).
