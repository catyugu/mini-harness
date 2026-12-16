# Attachments

English | [中文](README.zh.md)

Inject `harnessAttachments`. [File Upload](../file-upload/README.md) checks the caller and draft target. Pass the handle from `stage` with the record, then dispose it on acceptance or discard. A SHA-256 ID alone grants no access. Reads require the conversation and a committed reference. The Web Entry streams downloads; export verifies the digest and includes original bytes.

The default provider hashes a private stream once, flushes it and atomically publishes a read-only file. A short Home lease serializes publication, holds and last release. Drafts, independent conversations and forks share one original. Neither acceptance nor forking copies it or scans the payload. Copy originals into a workspace before editing.

A replacement owns `session/retain`, `session/resource-available` and `session/export`. Retain before commit; release via [Sessions](../../session/sessions/README.md) after unpublication. At startup the default provider reconciles abandoned holds against committed history. A live Host lease protects pending uploads and drafts.
