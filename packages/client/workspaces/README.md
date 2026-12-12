# Client Workspaces

The browser face of [Workspaces](../../workspaces/README.md). It owns the catalog projection client, directory browsing and workspace mutations used by conversation views and file browsers. Workspaces owns the records, the catalog and the server routes; this package consumes them and is never imported by a Host module.

## Exports

The workspace browser contract is installed for external plugins and shared with sibling packages.

| Import                                                                                | Purpose                                                  |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `@catyugu/mini-harness/workspaces/browser` ([`browser/api.ts`](src/browser/index.ts)) | `miniWorkspaces` browser service and `DirectoryListing`. |

Extension parsing stays with the host package as `@mini-harness/workspaces/file-type`, because the server graph reaches it through the shared file-preview content module.

## The browser service

[`setup.ts`](src/browser/setup.ts) registers `miniWorkspaces`: it refreshes the catalog through the `workspaces` projection, forwards directory browsing to `/api/workspaces/directories`, and mutates the catalog through the same routes. The `workspace-web` adapter of Workspaces publishes this module; consumers use the exports above rather than the entry itself.

[File Preview](../../files/file-preview/README.md) owns its resource descriptors and replaceable preview capability; [Files](../../files/files/README.md) owns directory navigation. Neither contract belongs to the workspace catalog. Workspace-relative path identity and the shared Markdown link-navigation helper stay in Workspaces, because they also serve the server graph and independent workspace views.
