# Client Workspaces

The browser face of [Workspaces](../../workspaces/README.md). It owns the catalog projection client, directory browsing and workspace mutations used by conversation views and file browsers. Workspaces owns the records, the catalog and the server routes; this package consumes them and is never imported by a Host module.

## Exports

Two keys are installed for external plugins; the rest are workspace-internal modules for sibling packages.

| Import                                                                                                             | Purpose                                                   |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `mini-harness/workspaces/browser` ([`browser/api.ts`](src/browser/api.ts))                                         | `miniWorkspaces` browser service and `DirectoryListing`.  |
| `mini-harness/file-preview` ([`browser/file-preview.ts`](src/browser/file-preview.ts))                             | `PreviewResource`, `PreviewTarget` and `miniFilePreview`. |
| `@mini-harness/client-workspaces/browser/route` ([`route.ts`](src/browser/route.ts))                               | `workspaceRoute(id, resource)` for workspace URLs.        |
| `@mini-harness/client-workspaces/browser/file-views` ([`file-views.ts`](src/browser/file-views.ts))                | `fileRoute`, `useFileRead` and `WorkspaceView`.           |
| `@mini-harness/client-workspaces/browser/file-navigation` ([`file-navigation.ts`](src/browser/file-navigation.ts)) | Markdown link binding and workspace link icons.           |

Extension parsing stays with the host package as `@mini-harness/workspaces/file-type`, because the server graph reaches it through the shared file-preview content module.

## The browser service

[`setup.ts`](src/browser/setup.ts) registers `miniWorkspaces`: it refreshes the catalog through the `workspaces` projection, forwards directory browsing to `/api/workspaces/directories`, and mutates the catalog through the same routes. The `workspace-web` adapter of Workspaces publishes this module; consumers use the exports above rather than the entry itself.

The file preview and link navigation modules let conversation views and file browsers share a replaceable preview provider without importing its implementation. Workspace-relative path identity stays in Workspaces, because the server graph owns it too.
