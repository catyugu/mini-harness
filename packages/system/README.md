# Processes, terminals and approval

English | [中文](README.zh.md)

Use the process provider to own an operating-system resource. The terminal plugin adds shell behavior. Approval can gate a request, but cannot override tool access.

| Package                                 | Responsibility                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------- |
| [process](process/README.md)            | Starts native processes and pseudo-terminals and manages their lifetime.                |
| [terminal](terminal/README.md)          | Selects an interpreter and exposes commands and persistent terminals to a conversation. |
| [approval](terminal/approval/README.md) | Handles prompts, deadlines and remembered session grants.                               |
