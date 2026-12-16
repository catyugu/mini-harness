# Session history and storage

English | [中文](README.zh.md)

A branch, an owned child session and a stored file have different lifetimes. Change how data is stored without changing the identity rules.

| Package                            | Responsibility                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| [sessions](sessions/README.md)     | Owns identities, ancestry, history branches, uploads and deletion.                  |
| [session-fs](session-fs/README.md) | Persists per-session metadata, JSONL history and content-addressed uploads on disk. |
