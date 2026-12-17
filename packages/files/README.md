# File access and previews

English | [中文](README.zh.md)

The file provider decides how to access a path. Tools, the file tree and previews use that provider for different operations. A workspace is not a sandbox.

| Package                                | Responsibility                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [file-access](file-access/README.md)   | Exposes filesystem operations through the provider selected in scope.                                                     |
| [files](files/README.md)               | Makes files available to agent tools and the browser tree.                                                                |
| [attachments](attachments/README.md)   | Replaceable original-store contract.                                                                                      |
| `attachment-local`                     | Streams and deduplicates originals on disk.                                                                               |
| `attachment-references`                | Defines committed metadata, reference lookup and download addresses.                                                      |
| `attachment-input`                     | Validates, uploads and submits editable drafts.                                                                           |
| `attachment-history`                   | Resolves committed references for model input and authorized downloads.                                                   |
| `attachment-card`                      | Displays an original or in-progress upload without owning either.                                                         |
| [file-upload](file-upload/README.md)   | Standalone streaming transport, temporary files, and receipts.                                                            |
| [file-preview](file-preview/README.md) | Defines preview resources and serves read-only content. The [browser view](../client/file-preview/README.md) displays it. |
