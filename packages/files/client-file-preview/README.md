# File preview in the browser

English | [中文](README.zh.md)

The [File Preview](../file-preview/README.md) Host Entry contributes `@catyugu/mini-harness/client-file-preview/frontend/browser`. This browser plugin supplies `miniFilePreview`. Use that service rather than constructing its tabs or dialogs yourself.

The view uses [Layout](../../client/ui-layout/README.md) for tabs and dialogs and [UI Runtime](../../client/ui-runtime/README.md) for shared reads. It sends directory links to the file tree when available. If a file cannot be read, the view reports the error without choosing a different file. Closing the last view releases the read; closing a preview never deletes the original.
