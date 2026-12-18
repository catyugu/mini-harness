# File access and previews

English | [中文](README.zh.md)

The file provider decides how to access a path. Tools, the file tree and previews use that provider for different operations. A workspace is not a sandbox.

| Package                                              | Responsibility                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [file-access](file-access/README.md)                 | Exposes filesystem operations through the provider selected in scope.                                             |
| [files](files/README.md)                             | Makes files available to agent tools and the browser tree.                                                        |
| [file-upload](file-upload/README.md)                 | Standalone streaming transport, temporary files, and receipts.                                                    |
| [file-preview](file-preview/README.md)               | Serves read-only previews and supplies a replaceable browser view.                                                |
| [client-file-preview](client-file-preview/README.md) | Owns the replaceable browser preview and delegates directory links to the available tree.                         |
| [files-web](files/README.md)                         | Serves workspace tree and search requests using the active file service; it does not open or modify files itself. |
| [workspace-files](workspace-files/README.md)         | Implements workspace file listing, search and edit tools against the active file provider.                        |

For original storage, drafts and history, see the [attachments group](../attachments/README.md).
