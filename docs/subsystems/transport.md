# Server and browser transport

[Transport](../../packages/transport/README.md) provides HTTP route registration, upgrades, response framing, the browser entry wire contract and revision notifications. The Web Profile selects the listener and authentication plugins. Feature packages own shared endpoint schemas and resource operations; Transport validates both sides of the boundary from those declarations.

[UI Gateway](../../packages/web/ui-gateway/README.md) derives the browser bootstrap from the Profile and Loader and exposes the change feed from Transport. [UI Runtime](../../packages/client/ui-runtime/README.md) loads browser entries, makes schema-derived authenticated calls and refreshes projections when a revision changes or connectivity returns.

Revision notifications identify the affected projection domain and resource. A consumer reads the authoritative domain snapshot rather than treating the change stream as its data store. Run replay is separate: Conversation Execution exposes sequenced execution events, with durable conversation history from Sessions. Disconnecting a browser does not cancel execution.

Route registrations and subscriptions have activation/request lifetimes. Removing a route cancels and drains pending handler calls. If a handler returns while leaving a response stream open, the feature owns that stream's later cleanup; global Transport shutdown closes open responses. Browser plugins bind requests and view subscriptions to their own lifetime. Scope-addressed calls use the mounted composition, not an arbitrary client-chosen server object.

See the owning packages for the exact route, revision and replay contracts; see [security](../../SECURITY.md) for the trust boundary.

Business requests use `endpoint({ method, path, input, output })`, `routes.register(endpoint, handler)` and `remoteCall(ctx, endpoint, input, signal)`. Path, query/body fields and responses share a single declaration; raw routes remain explicit for specialized transfers. Public configuration protocols are generic transport contracts, while their Host handler delegates all writes to the Profile owner.
