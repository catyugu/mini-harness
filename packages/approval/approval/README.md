# Approval

English | [中文](README.zh.md)

Inject `harnessApprovals` from `@catyugu/mini-harness/approval`. Give each equivalent operation a provider-namespaced key, source, title and message. `request(sessionId, request, context, execute)` checks tool admission and starts the operation when granted. The provider still owns resource cleanup.

## Decisions and deadlines

Standard asks unless a matching session grant exists. Full trust skips prompts, not [Tool Access](../../tools/tool-policy/README.md). Modes and remembered grants follow session forks. An owned child inherits the nearest recorded ancestor mode until it selects its own.

Under **Plugins → Terminal**, set the default for new conversations and the timeout (30 seconds by default). The server decides expiry; the composer counts down from `remainingMs`. While waiting, input delivery pauses. Stop cancels foreground requests. Denial or expiry leaves the operation unexecuted and returns a denial to the Run; do not retry.

Disabling Approval cancels requests and removes its controls, not [Terminal](../../terminal/terminal/README.md). Re-enabling restores saved modes and grants. Treat approval as accident prevention, not a sandbox.
