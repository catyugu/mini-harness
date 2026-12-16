# Tool policy

English | [中文](README.zh.md)

The plugin owns conversation tool access, its Web routes and the composer picker. Normal mode allows enabled tools. Read-only admits only `access: 'always'` and restricts descendants. The mode is persisted as State and inherited on a fork. [Tools](../../tools/README.md) checks policy at discovery and invocation. Approval is independent; it does not bypass a read-only restriction.
