# Input

Input defines user-message and attachment contracts and validates submitted content before it becomes model input. It owns conversion and validation, while [Sessions](../../session/sessions/README.md) owns original-byte storage and [Conversation Execution](../conversation-execution/README.md) owns admission and durable delivery.

## Public contracts and usage

The browser-safe `mini-harness/input` export exposes the types in [message.ts](src/message.ts):

- `Attachment`: a name, MIME type and canonical base64 payload submitted by a client.
- `StoredAttachment`: the original name, MIME type, SHA-256 identity and byte count of a stored upload.
- `PreparedMessage`: original user text and stored upload metadata, with original uploaded images in attachment order when preparation changed the model-facing images.
- `InputSource`: identifies user, agent, plugin and task input for preparation hooks.
- `AcceptedInput`: the `runs/input-accepted` event carries the durable input identity, source, requested model and effective model.

For example, a caller can supply a UTF-8 attachment in a conversation input:

```ts
import type { Attachment } from 'mini-harness/input';

const attachments: Attachment[] = [{ name: 'note.txt', mimeType: 'text/plain', data: 'aGVsbG8=' }];
```

Pass this array with the message to the [Conversation Execution API](../conversation-execution/README.md). Conversation Execution prepares the input and stores the originals through Sessions. [Conversation](../conversation/README.md) owns draft attachments, the file chooser and the `/file` command. The composer and server preparation share attachment limits.

## Preparation behavior

[prepare.ts](src/prepare.ts) validates the entire input and returns model-visible text, image blocks, original presentation metadata and original bytes keyed by a SHA-256 content identity. The function itself does not create files. Sessions persists those validated bytes and returns the model/presentation portion to its caller.

The current contract accepts at most eight attachments, up to 6 MiB each and 12 MiB combined. Text is bounded to 200,000 characters; an empty message requires an attachment. Attachment names, base64 encoding and MIME data are validated, and PNG, JPEG, GIF and WebP images must match their expected file signatures. Validation failures use the shared `invalid_input` operational error.

Small valid UTF-8 text attachments are included in model text. Supported images become image blocks. For other uploads, model input gives the stored ID and describes access through Shell’s `attachmentIds` argument. The byte and type checks in the source are authoritative; this package does not decode arbitrary documents or execute attachment content.

Preparation preserves the submitted user text for display independently from augmented model input. It does not select a model or decide whether that model accepts images. The execution strategy applies the selected model's capabilities and persists the accepted input through Sessions.

## Testing

Input derives upload IDs using the Sessions content identity contract.

[Input tests](tests/prepare.test.ts) cover encoding, image signatures and attachment limits. [Run execution tests](../conversation-execution/tests/agent-execution.test.ts) cover model-capability handling. [API feature tests](../../../test/system/api-features.test.ts) cover original upload storage and retrieval, including conversations without a workspace. [Session log tests](../../session/sessions/tests/log.test.ts) cover the separation of model input and original presentation.
