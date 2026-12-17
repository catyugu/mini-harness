# Web App

English | [中文](README.zh.md)

The Web patch enables `core:web-server`. It owns the listener, public resources, authenticated upgrades and status URL. A separate authentication plugin keeps a random credential for the Host launch, including Web reactivation. [HTTP routes](../../transport/http-routes/README.md) owns routes and upgrade handlers; [projection notices](../../transport/projection-notices/README.md) owns revision counters.

## Startup

The module declares `--port`, `--no-open` and `--detached`. Port overrides apply to one invocation. Web owns listening and opening the browser. Host starts the independent child and waits for readiness without logging the browser credential. Web validates browser declarations during Profile transactions. Headless does not mount Web.

The HTML shell is `public/index.html`. In `src/client.ts` the bootstrap takes the token from the URL fragment, hands it to Transport, clears the fragment and starts the browser Cordis graph. It dispatches notices through `src/browser/projections.ts`. Only the private build manifest’s chunks, stylesheets and assets may be served.

## Browser resources

The import map includes the application exports and configured `libraries`. Changing it requires a Profile restart and page reload; ordinary toggles leave it intact. The import map and editor styles use the page’s CSP nonce.

A Host may use `contributeFrontend` to select a [browser companion](../../../docs/plugins.md) relative to its own module. Independent `runtime: browser` entries resolve from their declarations. On commits and lifecycle changes the server projects ready entries, endpoints and public configuration with full IDs, versions and per-entry failures. The browser disposes styles with the last owning Fiber. Settings delegates writes to the Profile transaction.
