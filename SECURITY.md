# Security model

English | [中文](SECURITY.zh.md)

**mini-harness is not a sandbox.** The default Web listener binds to `127.0.0.1`. Its API requires a random bearer credential generated once per Host launch. Treat the launch URL and `mini-harness status` output as secrets. The browser retains the credential in the tab. The detached log omits it. Restart invalidates the old credential; open the new URL.

## Local execution

- A workspace is a working directory, not a permission boundary. [File Access](packages/files/file-access/README.md) can resolve absolute paths, links and junctions outside it. Shell commands inherit the Host environment, user permissions and network access. Child-process cleanup is not isolation.
- Read-only excludes tools marked `access: 'normal'` and restricts descendants. Trusted in-process JavaScript is not confined by this policy. Review plugins and replacement services before installing or enabling them. Browser plugins can use the authenticated API.
- [Skills](packages/skills/skills/README.md) can follow links outside discovery roots. Treat instructions and linked resources from a repository as untrusted until reviewed.

## Approval

With both Terminal Approval Policy and [Approval](packages/system/terminal/approval/README.md) enabled, Ask when needed prompts for recognized dangerous commands and interactive terminal openings. Detection is heuristic. A remembered command grant covers the exact interpreter, working directory and command. Opening a terminal grants subsequent interactive input. Fresh child conversations need their own grants; forks copy durable grants and then change independently.

Full trust or disabling either plugin removes prompts, not the independent Tool Access check. When an interrupted command has no committed result, verify its effects before retrying. Restart does not automatically rerun the tool.

## Data and credentials

Restrict access to `~/.mini-harness` or the selected `MINI_HARNESS_HOME`, especially on Windows. Provider keys and plugin secrets belong in `.credentials.yaml` or supported environment references. Do not put them in browser-visible configuration. Session logs, original uploads and exports can contain sensitive data. Supported images and attachment metadata reach the selected provider; tools can read stored files. [Deletion](docs/session-log.md) includes owned descendants but not backups, filesystem snapshots or provider logs.

## Plugins and forwarding

Local [Profile](docs/profiles.md) YAML may execute `!!js` expressions. CLI help can import selected modules even without activation. npm lifecycle scripts are disabled by default for Profile package operations. Installing a package does not activate it. HTTP settings accept data only. Keep published browser assets free of secrets and mark public fields explicitly.

A trusted gateway owns viewer authentication, authorization, pairing and listener lifetime. Forwarded Origin and Host checks do not implement a read-only viewer. Enforce that restriction at the gateway. Shutdown is local only.
