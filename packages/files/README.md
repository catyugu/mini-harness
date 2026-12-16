# File access and previews

English | [中文](README.zh.md)

The file provider decides how to access a path. Tools, the file tree and previews use that provider for different operations. A workspace is not a sandbox.

| Package                                | Responsibility                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [file-access](file-access/README.md)   | Exposes filesystem operations through the provider selected in scope.                                                     |
| [files](files/README.md)               | Makes files available to agent tools and the browser tree.                                                                |
| [attachments](attachments/README.md)   | Stores shared originals and manages access and lifetime.                                                                  |
| [file-upload](file-upload/README.md)   | Draft file transfer, receipts and presentation.                                                                           |
| [file-preview](file-preview/README.md) | Defines preview resources and serves read-only content. The [browser view](../client/file-preview/README.md) displays it. |
