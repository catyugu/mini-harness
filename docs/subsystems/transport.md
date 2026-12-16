# Server and browser transport

English | [中文](transport.zh.md)

[Web App](../../packages/app/web-app/README.md) authenticates requests and serves the browser bootstrap. [Transport](../../packages/transport/README.md) owns routes, upgrades, framing, browser calls and reconnection. Features own the endpoint schemas and data. Follow the [security model](../../SECURITY.md).

## Choosing a contract

- Use one `endpoint` for a typed request and result. Use `defineRemoteService` and `harnessRoutes.expose` when a complete capability must follow provider activation. A raw file transfer keeps its own framing.
- Read snapshots after revision notices. [UI Runtime](../../packages/client/ui-runtime/README.md) refreshes affected projections. Do not reconstruct domain state from invalidations.
- For a conversation, resume its ordered snapshot and delta stream across Run boundaries and idle periods. Recover missing deltas with a fresh snapshot.

Route disposal cancels and drains outstanding handlers. If a stream lives longer than the handler's promise, its owner must close it separately. Browser requests follow the caller's lifetime. See [remote service examples](../plugins.md).
