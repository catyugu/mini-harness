# Platform capabilities

English | [中文](README.zh.md)

This directory is not an import address. Each independent contract has one owner.

- `@catyugu/mini-harness/environment`: Home and working directory identity.
- `@catyugu/mini-harness/path-containment`: Lexical path containment, not symlink confinement.
- `@catyugu/mini-harness/module-resolution`: Resolve ESM from a declaring module.
- `@catyugu/mini-harness/frontend-contribution`: Attach a browser companion for one Fiber lifetime.
- `@catyugu/mini-harness/immutable-json`: Freeze owned JSON values.
- `@catyugu/mini-harness/atomic-file`: Atomic file replacement and directory sync, not a multi-file transaction.
- `@catyugu/mini-harness/json-file`: Read and serialize JSON files.
- `@catyugu/mini-harness/file-lease`: Cross-instance native file lease; release on disposal or process exit.
- `@catyugu/mini-harness/local-secret`: Read and write owner-only credentials.
- `@catyugu/mini-harness/content-digest`: SHA-256 over bytes, without deciding what the digest identifies.
- `@catyugu/mini-harness/image-format`: Recognize image media types and byte signatures.
- `@catyugu/mini-harness/operation-error`: Classify errors safe to show to callers.
- `@catyugu/mini-harness/plugin-config`: Define and project public configuration schema fields.
- `@catyugu/mini-harness/localized-text`: Describe translatable text without a renderer.
- `@catyugu/mini-harness/plugin-icon`: Describe a symbolic or inline icon without a renderer.
- `@catyugu/mini-harness/abort-wait`: Cancel a wait, not the operation.
- `@catyugu/mini-harness/yaml-edit`: Edit YAML without changing other aliases.

Lease sidecars persist. `tryLease` never waits; `acquireLease` supports a deadline and cancellation; synchronous `withLease` retries for up to 40 ms. Do not replace a locked sidecar or hold a document lease across a network wait.
