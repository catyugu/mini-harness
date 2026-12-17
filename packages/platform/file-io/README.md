# Atomic file I/O

English | [中文](README.zh.md)

`@catyugu/mini-harness/file-io`

Use `writeAtomic` or `writeJson` for a single atomic replacement; use `syncDirectory` when the caller must synchronize the containing directory. These operations are not a multi-file transaction. `readJson(file, fallback)` clones its fallback for a missing file; malformed JSON is an error.
