# Platform capabilities

English | [中文](README.zh.md)

This directory is not an import address. Each independent contract has one owner.

- `@catyugu/mini-harness/path-containment`: Lexical path containment, not symlink confinement.
- `@catyugu/mini-harness/immutable-json`: Freeze owned JSON values.
- [file-io](file-io/README.md): Atomically replaces a file, syncs a directory, and reads or writes JSON.
- `@catyugu/mini-harness/file-lease`: Cross-instance native file lease; release on disposal or process exit.
- `@catyugu/mini-harness/local-secret`: Read and write owner-only credentials.
- `@catyugu/mini-harness/content-digest`: SHA-256 over bytes, without deciding what the digest identifies.
- `@catyugu/mini-harness/image-format`: Recognize image media types and byte signatures.
- `@catyugu/mini-harness/operation-error`: Classify errors safe to show to callers.
- `@catyugu/mini-harness/localized-text`: Describe translatable text without a renderer.
- `@catyugu/mini-harness/abort-wait`: Cancel a wait, not the operation.
- `@catyugu/mini-harness/yaml-edit`: Edit YAML without changing other aliases.

Lease sidecars persist. `tryLease` never waits; `acquireLease` supports a deadline and cancellation; synchronous `withLease` retries for up to 40 ms. Do not replace a locked sidecar or hold a document lease across a network wait.

- [string-delta](string-delta/README.md): Encode reversible changes between two strings.

- [environment](environment/README.md): Home and working directory identity.
- [module-resolution](module-resolution/README.md): Resolve ESM from a declaring module.
