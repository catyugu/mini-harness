# UI Gateway

Publishes the browser composition derived from the Profile and its active server Entries. It serves the bootstrap and projection change feed through Transport. UI Runtime mounts the entries in a separate Cordis graph.

## Activation and endpoints

The [Web Profile](../../../profiles/web.patch.yml) enables the Gateway as `core:ui`. The [manifest](src/manifest.ts) injects the Profile, Loader, routes and revision notifications.

| Endpoint                          | Response                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/bootstrap`              | The browser entries and any per-entry publication errors in Transport's [bootstrap format](../../transport/src/shared/client-bootstrap.ts). |
| `GET /api/changes`                | Newline-delimited JSON beginning with a revision snapshot and followed by projection change notices.                                        |
| `PATCH /api/settings/plugins/:id` | Apply a patch to the public configuration of a published Entry with a native host `Config`.                                                 |

The Web listener uses `harnessGateway.asset(pathname)` to look up published plugin resources. If Cordis reactivates the listener during a Profile transaction, it reopens the active port without rotating the credential. Transport handles response framing, heartbeats and slow clients.

## Browser publication

A Client-only plugin declares an ordinary Host entry and exports its browser implementation at `<entry>/client`. Gateway resolves that export from an active Loader entry without importing the Client in Node. Client entry metadata may declare `clientRoutes` as HTTP method/path pairs. Gateway checks the authoritative Transport route registry after graph reconciliation; a missing route suppresses the dependent Client entry without disabling its Host entry or requiring a particular API provider ID. An active server entry can use that same explicit override or let Gateway read its optional browser metadata. Gateway resolves explicit browser specifiers relative to their declaring YAML files. Browser modules are imported only by the browser.

Shipped browser modules use their canonical compiled URLs so their imports share the same Cordis runtime. The build extracts ordered CSS imports from built-in browser entry modules; Gateway publishes their stylesheets for the lifetime of those entries. External resources use versioned URLs and include the selected entry, ordered styles and the contents of an explicitly named public build directory. Publish dedicated browser output. See the [plugin packaging reference](../../../docs/plugins.md) for the metadata fields.

Gateway refreshes publication when the Loader settles a composition change or a top-level server entry changes activation state. An asset discovery failure appears as a browser diagnostic for that entry. The server entry can still activate and provide services.

A paired Entry publishes the fields explicitly named by its configuration owner's `metadata.publicConfig`. The Gateway accepts browser settings patches for those fields and the Profile validates the candidate against the owner's native `Config`.

## Verification

[Browser graph tests](../../../test/system/browser-graph.test.ts) cover canonical module URLs, publication errors, and the external asset allowlist. [Browser projection tests](../ui-runtime/tests/projections.test.ts) cover the receiving side.
