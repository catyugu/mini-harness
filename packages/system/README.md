# Processes, terminals and approval

English | [中文](README.zh.md)

Use the process provider to own an operating-system resource. The terminal plugin adds shell behavior. Approval can gate a request, but cannot override tool access.

| Package                                                      | Responsibility                                                                                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [process](process/README.md)                                 | Starts native processes and pseudo-terminals and manages their lifetime.                                                                             |
| [terminal](terminal/README.md)                               | Selects an interpreter and exposes commands and persistent terminals to a conversation.                                                              |
| [approval](terminal/approval/README.md)                      | Handles prompts, deadlines and remembered session grants.                                                                                            |
| [terminal-http](terminal-http/README.md)                     | Reports the shell dialects available from the active terminal; it never starts a process.                                                            |
| [approval-http](approval-http/README.md)                     | Lists pending approvals and routes decisions to the correct scoped authority; it does not grant permissions itself.                                  |
| [workspace-http](workspace-http/README.md)                   | Exposes workspace registration, listing and removal and contributes the workspace browser view. Workspace identity remains in the workspace service. |
| [workspace-catalog](workspace-catalog/README.md)             | Registers canonical workspace identities and persists their order, names and lifetime on the native file system.                                     |
| [shell-terminal](shell-terminal/README.md)                   | Implements shell commands and persistent interactive terminals through the replaceable process service.                                              |
| [session-approval](session-approval/README.md)               | Owns the deadlines, decisions and session grants for approvals, independent of the browser panel and HTTP API.                                       |
| [terminal-command-policy](terminal-command-policy/README.md) | Selects which terminal operations warrant approval; it does not execute commands or grant access.                                                    |
| [approval-settings](approval-settings/README.md)             | Renders approval defaults in the active terminal settings slot; it does not decide requests or grant access.                                         |
| [terminal-settings](terminal-settings/README.md)             | Renders the selected terminal provider’s interpreter, timeouts and output limits. It never creates a terminal.                                       |

Write consumers against the [process contract](process/README.md). The [native process provider](native-process/README.md) owns platform-specific start and termination behavior.
