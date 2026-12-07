# Tool policy

Owns conversation tool access, Web routes and the left-hand composer picker. Normal mode admits enabled tools; Read-only excludes tools that declare `access: 'normal'` and restricts descendants. The mode is persisted as State and inherited on Fork. Tools enforces the policy at discovery and invocation; approval is independent.
