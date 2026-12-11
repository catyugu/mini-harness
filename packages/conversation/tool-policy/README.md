# Tool policy

Owns conversation tool access, Web routes and the left-hand composer picker. Normal mode admits enabled tools; Read-only admits only tools that declare `access: 'always'` and restricts descendants. The mode is persisted as State and inherited on Fork. Tools enforces the policy at discovery and invocation; approval is independent.

The browser picker contributes to the session-maybe `conversation.input.permission` slot and uses the shared Select control. `miniPermissions.forScope(scope, signal, workspace?)` acquires permissions for an explicit session, or follows the supplied workspace observable for a new-conversation draft. Tool Policy owns one draft map keyed by workspace; mounted pickers share that source and session readers share resource leases. Actions retain the originating composer identity for feedback. An unavailable read never appears as Normal, and inherited read-only permissions remain immutable.
