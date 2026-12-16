# File upload

English | [中文](README.zh.md)

The browser `transferQueue` sends files with a small pool of Workers. Each request streams its file and reports progress; cancellation removes a queued request or stops its Worker. Retrying queues a new request from byte zero.

The host `receive` checks the declared size while streaming into a private temporary file and computes its digest once. The consumer may adopt the completed file atomically; disposal removes what was not adopted. `uploadClient` and `uploadReceipt` bind opaque transfer proofs to the HTTP caller. [Attachments](../attachments/README.md) is a consumer, not a dependency.
