# Tool policy

Owns conversation tool access, Web routes and the left-hand composer picker. Normal mode admits enabled tools; Read-only admits only tools that declare `access: 'always'` and restricts descendants. The mode is persisted as State and inherited on Fork. Tools enforces the policy at discovery and invocation; approval is independent.

Native callers can change the local preference under an ancestor restriction; effective access stays read-only. The Web picker edits effective access and rejects a request to switch to Normal while an ancestor restricts it.
