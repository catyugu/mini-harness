# Tool policy

Owns conversation tool access, Web routes and the left-hand composer picker. Normal mode admits enabled tools; Read-only admits only tools that declare `access: 'readOnly'` and restricts descendants. The mode is persisted as State and inherited on Fork. Tools enforces the policy at discovery and invocation; approval is independent.
