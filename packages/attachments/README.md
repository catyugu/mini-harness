# Attachments

English | [中文](README.zh.md)

These packages can be used or replaced independently. This directory has no public entry and does not activate plugins. Generic [file upload](../files/file-upload/README.md) transports bytes without reading drafts or sessions.

- [attachments](attachments/README.md): Original-store contract for streaming, publishing and reading a verified file.
- [attachment-local](attachment-local/README.md): Filesystem provider that publishes content-addressed originals and reuses identical bytes.
- [attachment-references](attachment-references/README.md): Records message attachment identities and constructs authorized download references.
- [attachment-input](attachment-input/README.md): Authenticates editable drafts and transfers their references to accepted messages.
- [attachment-history](attachment-history/README.md): Reads committed message references for downloads, model input and historical presentation.
- [attachment-card](attachment-card/README.md): Renders pending and committed files without owning their state.
