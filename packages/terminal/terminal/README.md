# Terminal

English | [中文](README.zh.md)

The `terminal` Entry provides `shell` and persistent terminals. Both use the conversation's working directory (workspace root or startup directory), interpreter configuration, output budget and optional [Approval](../../approval/approval/README.md). Change the interpreter and limits under **Plugins → Terminal**. Disabling Terminal drains its terminals and removes both tool surfaces.

## One-shot commands

The native default is CMD on Windows and `sh` on POSIX. Pick an available interpreter with `shell` or configure paths in `config.executables`, for example `executables: { bash: /opt/bin/bash }`. An invalid explicit path does not fall back. Defaults: `timeoutMs` is 120000 and `maxOutputBytes` is 64000 per stream. Excess UTF-8 output goes to temporary files named by `stdoutOverflow` and `stderrOverflow`.

Windows sets CMD to code page 65001 and configures Python and PowerShell for UTF-8. Each pipe selects a decoder independently; mixed encodings may require explicit program configuration. Stop and Interrupt cancel foreground work and wait for [Process](../../process/process/README.md) cleanup. A termination failure is an error, not a successful cancellation. A forced drain reports `outputComplete: false` and `truncated: true`. For independent work use [Background](../../background/background/README.md) and keep the process in that task's foreground.

## Persistent terminals

1. `terminal_open` returns a conversation-local ID and revision 0. Read the prompt before sending input. `terminal_list` lists both running and exited terminals; at most eight can be retained. With a terminal-capable shell, all five tools are available before and after opening a terminal, subject to tool policy. Without that capability, only management tools remain while the conversation owns a terminal.
2. `terminal_send` writes raw input. Use `\r` for Enter and `\x03` to interrupt the foreground program. Each send waits for newer output. `terminal_read` with the previous revision waits for a change; without it, the current screen is returned. Each snapshot replaces the previous one. Cancelling a wait does not undo input.
3. `terminal_close` releases the screen and process. Exited terminals keep their final screen until closed. A terminal survives a Run or browser disconnect, not session deletion, provider unload or application restart.

## Permission boundary

`terminal-approval-policy` evaluates one-shot commands and terminal openings in the caller's scope. The default policy flags recognized dangerous commands and interactive openings. A grant to open a terminal covers subsequent input. Read-only closes affected terminals. Switching from Full trust to Standard closes terminals opened under Full trust. Neither disabling prompts nor trusting a command overrides [Tool Access](../../tools/tool-policy/README.md).

The root is no longer a shared import: move existing imports of schemas, endpoint contracts and types from `@catyugu/mini-harness/terminal` to `@catyugu/mini-harness/terminal/shared`. The root now only activates the Host route adapter for `terminal-web`.
