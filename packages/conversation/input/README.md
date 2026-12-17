# Input

English | [中文](README.zh.md)

The browser-safe `@catyugu/mini-harness/input/shared` contract separates user text from model input and named, contributor-owned presentation data. [Conversation](../conversation/README.md) owns draft identity and delivery. [File Upload](../../files/file-upload/README.md) owns file transfer.

## Prepare and deliver

A submission permits up to 200,000 characters of user text. Empty text requires a contribution that can produce input. Preparation combines the user text and the contributions' model text, counts input images for capability checks and keeps the user text separate for display. It does not read or write any files.

A consumer renders only the presentation parts it owns. `InputSource` distinguishes user, agent, plugin and task submissions. The `conversation/input-delivered` event carries the message identity, committed entry identity, source and requested and effective models.
