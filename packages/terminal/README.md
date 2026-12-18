# Terminal

English | [中文](README.zh.md)

- [shell-terminal](shell-terminal/README.md): Implements shell commands and persistent interactive terminals through the replaceable process service.
- [terminal](terminal/README.md): Defines shell configuration, operation and remote terminal contracts.
- [terminal-command-policy](terminal-command-policy/README.md): Selects which terminal operations warrant approval; it does not execute commands or grant access.
- [terminal-http](terminal-http/README.md): Reports the shell dialects available from the active terminal; it never starts a process.
- [terminal-settings](terminal-settings/README.md): Renders the selected terminal provider’s interpreter, timeouts and output limits. It never creates a terminal.
