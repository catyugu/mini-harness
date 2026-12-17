# File upload

English | [中文](README.zh.md)

The browser `transferQueue` sends files with a small pool of Workers. Each request streams its file and reports progress; cancellation removes a queued request or stops its Worker. Retrying queues a new request from byte zero.

The host `receive` checks the declared size and computes the digest while streaming into an exclusively created file. The caller owns the private staging path, verifies its lifetime, and adopts or removes the file. [Attachments](../../attachments/attachments/README.md) is a consumer, not a dependency.
