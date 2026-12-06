# UI Gateway

Publishes the browser composition derived from the Profile and its active server Entries. It serves the bootstrap and projection change feed through Transport. UI Runtime mounts the entries in a separate Cordis graph.

## Activation and endpoints

The [Web Profile](../../profiles/web.yml) enables the Gateway as `core:ui`. The [manifest](src/manifest.ts) injects the Profile, Loader, routes and revision notifications.

| Endpoint                          | Response                                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/bootstrap`              | The browser entries and any per-entry publication errors in the [bootstrap format](../ui-runtime/src/shared/bootstrap.ts). |
| `GET /api/changes`                | Newline-delimited JSON beginning with a revision snapshot and followed by projection change notices.                       |
| `PATCH /api/settings/plugins/:id` | Apply a configuration patch to a published entry through the Profile.                                                      |

The Web listener uses `harnessGateway.asset(pathname)` to look up published plugin resources. Transport handles response framing, heartbeats and slow clients.

## Browser publication

An enabled browser-only Profile entry declares a `browser` ESM specifier. An active server entry can use that same explicit override or let Gateway read its optional browser metadata. Gateway resolves explicit browser and stylesheet specifiers relative to their declaring YAML files. Browser modules are imported only by the browser.

Shipped browser modules use their canonical compiled URLs so their imports share the same Cordis runtime. Gateway publishes only declared built-in stylesheets. External resources use versioned URLs and include the selected entry, ordered styles and the contents of an explicitly named public build directory. Publish dedicated browser output. See the [plugin packaging reference](../../docs/plugins.md) for the metadata fields.

Gateway refreshes publication when the Loader settles a Profile change or a top-level server entry changes activation state. An asset discovery failure appears as a browser diagnostic for that entry. The server entry can still activate and provide services.

A paired entry publishes its effective server configuration. A browser-only entry can declare `configSchema` to apply defaults and validate proposed changes before the Profile commits them. The module must default-export a synchronous Standard Schema that yields a configuration object. Startup validation errors appear in the entry's browser diagnostics. Keep credentials in `harnessPluginSecrets`.

## Verification

[Browser graph tests](../../test/system/browser-graph.test.ts) cover canonical module URLs, publication errors, and the external asset allowlist. [Browser projection tests](../ui-runtime/tests/projections.test.ts) cover the receiving side.
