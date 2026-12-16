# UI Runtime

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/ui-runtime` for observable sources, configuration editors, projections and shared resources. [Web App](../../app/web-app/README.md) starts the browser graph. [Transport](../../transport/README.md) owns authenticated calls and reconnection. Feature plugins own snapshots and views.

## Configuration and invalidation

`miniConfig.resolve(entryId)` follows a Host Entry independently of the browser roster and Settings dialog. Removing the owner publishes absence; editing a value updates its source. `clientConfig` validates against the shared schema and keeps current, inherited and authored values separate. Save with the accepted version. See [Settings](../../settings/README.md).

Register a projection through `miniProjections`. An invalidation refreshes its domain; reconnection refreshes all registered domains. Use `createNotifier(ownerSignal, report?)` for independent subscriptions and `notify()` after changing the owner's snapshot.

## Shared resource reads

Create one `createResourceProvider` per owning Fiber and authorization context. Supply a descriptor, canonical key and cancellable loader. Obtaining `source(descriptor)` and reading its snapshot are passive. The first subscription starts work. Use `acquire(descriptor, signal)` for explicit commands. Concurrent leases share a read; `read()` joins it and `refresh()` replaces it.

Aborting a single holder does not cancel other readers. The last release cancels work and resets the snapshot. Late results cannot replace the newer identity. Unloading waits for cleanup. See [File Preview](../../files/file-preview/README.md).
