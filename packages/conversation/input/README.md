# Input

English | [中文](README.zh.md)

The browser-safe `@catyugu/mini-harness/input` contract validates user text and attachments. [Conversation](../conversation/README.md) owns draft state, the file chooser and `/file`. [Sessions](../../session/sessions/README.md) stores the original bytes.

## Submit an attachment

```ts
import type { Attachment } from '@catyugu/mini-harness/input';

const attachments: Attachment[] = [{ name: 'note.txt', mimeType: 'text/plain', data: 'aGVsbG8=' }];
```

Send `attachments` with the message. A submitted `Attachment` carries a name, MIME type and canonical base64. A `StoredAttachment` keeps the original name, normalized MIME type, SHA-256 identity and byte count. `PreparedMessage` preserves user text separately from model input. `InputSource` distinguishes user, agent, plugin and task submissions.

## Validate before storing

A message permits 200,000 characters and up to eight attachments, at most 6 MiB each and 12 MiB total. Empty text needs an attachment. Verify names and encoding. Detect PNG, JPEG, GIF and WebP from bytes; an invalid claim for a supported image fails with `invalid_input`.

Preparation writes no files. It returns validated bytes, presentation data and an ordered index for the model. Supported images also become image blocks; other files are not inlined or executed. Each ID names an upload in the session directory. Execution checks model capabilities. `conversation/input-delivered` carries the logical message ID, committed entry ID, source and requested and effective models.
