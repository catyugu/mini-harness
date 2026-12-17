# Session history and storage

English | [中文](README.zh.md)

A branch, an owned child session and a stored file have different lifetimes. Change how data is stored without changing the identity rules.

| Package                                    | Responsibility                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| [sessions](sessions/README.md)             | Owns identities, ancestry, history branches, resource lifetime and deletion. |
| [session-fs](session-fs/README.md)         | Persists the catalog and JSONL history on disk.                              |
| [session-export](session-export/README.md) | Streams portable session history and referenced originals.                   |
