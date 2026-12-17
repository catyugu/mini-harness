# 原子文件读写

[English](README.md) | 中文

`@catyugu/mini-harness/file-io`

用 `writeAtomic` 或 `writeJson` 原子替换单个文件；如需同步父目录，由调用方调用 `syncDirectory`。这些操作不提供跨文件事务。文件不存在时，`readJson(file, fallback)` 返回默认值的副本；JSON 损坏时则报错。
