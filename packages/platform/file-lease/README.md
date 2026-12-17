# file-lease

English | [中文](README.zh.md)

Coordinates access to a local filesystem resource across Host processes. Dispose the lease when its critical section ends; do not replace the sidecar or hold it across network waits.

- Host: `@catyugu/mini-harness/file-lease` (`tryLease`, `acquireLease`).
