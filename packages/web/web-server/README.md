# Web Server

The [Web Profile](../../../profiles/web.patch.yml) enables `core:web-server`. It owns the HTTP listener, public assets and authenticated upgrades. The separate Web authentication plugin owns the instance credential. The Web server contributes its current openable address to the authenticated local process status query; it does not require the CLI to read the persisted credential. Transport owns HTTP routes, upgrade handlers and revision notifications.

The Web entry is an ordinary application plugin. It parses `--port`, `--detached`, `--no-open`, `--reset-token` and `--help` from the invocation and owns the listen and browser-open behavior. `--port` overrides the composed port for that invocation only; without it, the profile's configuration applies. With `--detached`, Web requests disposal of the initial composition before starting a new independent process with the same configuration and arguments. It waits for the child's authenticated running status before printing the access address; the detached log contains no browser credential.

The server serves its own built public directory and versioned browser output trees from active installed plugins. The package's [Client export](../../../docs/plugins.md#browser-entries) identifies its JavaScript entry. Static files must be regular files inside their published root. The page includes the build-derived SDK import map and shared styles, using the existing CSP nonce for the import map and editor style engine.

After Loader reconciliation the server derives the browser snapshot from ready Profile Entries, active endpoint registrations and effective configuration. It preserves full Entry IDs and reports failures per entry. The public configuration mirror uses only fields exposed by each Host Config schema and the version of its Profile or Home write target. Settings owns the configuration endpoints and delegates writes to the Profile transaction.

[UI Runtime](../../client/ui-runtime/README.md) activates the Client Entries in Cordis, refreshes the graph from the revision feed and releases entry styles with their last Fiber. Headless profiles do not activate the Web Server.
