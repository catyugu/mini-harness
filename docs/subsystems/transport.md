# Server and browser transport

[Transport](../../packages/transport/README.md) provides HTTP route registration, upgrades, response framing, the browser entry wire contract and revision notifications. The Web Profile selects the listener and authentication plugins. Feature packages own shared endpoint schemas and resource operations; Transport validates both sides of the boundary from those declarations.

[Web Server](../../packages/app/web-app/README.md) derives the browser bootstrap from the Profile and Loader. Transport owns the authenticated Client calls, change-feed endpoint and reconnection policy. [UI Runtime](../../packages/client/ui-runtime/README.md) loads browser entries and refreshes projections when Transport delivers a revision notice.

Revision notifications identify the affected projection domain and resource. A consumer reads the authoritative domain snapshot rather than treating the change stream as its data store. Session details use Conversation snapshots and ordered deltas across Run and idle intervals, with durable history from Sessions. Disconnecting a browser does not cancel execution.

Route registrations and subscriptions have activation/request lifetimes. Removing a route cancels and drains pending handler calls. If a handler returns while leaving a response stream open, the feature owns that stream's later cleanup; global Transport shutdown closes open responses. Browser plugins bind requests and view subscriptions to their own lifetime. Scope-addressed calls use the mounted composition, not an arbitrary client-chosen server object.

See the owning packages for the exact route, revision and replay contracts; see [security](../../SECURITY.md) for the trust boundary.

Remote capabilities group existing `endpoint({ method, path, input, output })` definitions with `defineRemoteService`, expose their handlers atomically via `harnessRoutes.expose`, and provide typed callable services directly through native object-form Cordis injection. Individual typed routes remain available for distinct transport operations. Path, query/body fields and responses share a single declaration; raw routes remain explicit for specialized transfers. Public configuration protocols are generic transport contracts, while their Host handler delegates all writes to the Profile owner.
