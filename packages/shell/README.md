# Shell

Shell contributes the `shell` tool and the optional `shell-terminal` Profile entry. It owns interpreter selection, Shell approvals, command output capture and conversation terminal IDs. [Process](../process/README.md) owns the native resources.

## One-shot commands

Shell is enabled in the base Profile. In **Settings → Built-in plugins → Shell**, choose the default interpreter and configure command timeouts, approval timeouts and the byte limit per output stream. The platform default is CMD on Windows and `sh` on POSIX. Shell discovers executable interpreters on the host, including Bash, PowerShell 7 (`pwsh`) and Windows PowerShell where installed. The tool lists what it found. Pass the optional `shell` argument to select an interpreter explicitly. An unavailable interpreter produces an error.

Commands run in the conversation's workspace and inherit the host environment. For uploads, pass `attachmentIds`. Copies are available under `MINI_HARNESS_ATTACHMENTS` during execution. Shell decodes stdout and stderr independently as UTF-8 and puts output beyond the per-stream limit in temporary files. Results expose `stdoutOverflow` and `stderrOverflow` for those files. On Windows, CMD switches to code page 65001 and Shell configures Python output as UTF-8. PowerShell also configures its console output for UTF-8. Programs that ignore their interpreter's encoding may need explicit configuration.

Foreground calls follow their invocation signal and timeout. Use [Background](../background/README.md)'s `start_background` for independent work. Both paths use the same command tool and invalidate the workspace file view after execution.

## Persistent terminals

**Persistent terminals** is enabled in the base Profile and can be switched off in Built-in plugins. It uses the default interpreter and the same workspace and output limit as Shell. Open a terminal with `terminal_open`, which returns an ID and an initial cursor. Read the first prompt before sending input. Send raw text with `terminal_send`, using `\r` for Enter. Pass the last cursor to `terminal_read` or `terminal_send` to observe new output. `terminal_interrupt` sends Ctrl+C. Use `terminal_list` to see the conversation's terminals and `terminal_close` to release them.

The terminal stores one bounded text stream, combining stdout and stderr. It removes ANSI display controls and measures output cursors in UTF-8 bytes. Its only terminal protocol reply is a fixed row 1, column 1 response to the ANSI cursor-position query used by PowerShell's line editor. Full-screen applications require a terminal emulator. A stale output cursor returns the retained tail and sets `truncated`. Reads distinguish output, wait timeout and terminal exit. Input may still be running when a wait ends. Cancelling the wait leaves the terminal and already-written input in place.

A conversation can hold up to eight running or exited terminals. An exited terminal releases its native process and retains its final output until closed. Terminals survive Runs and browser disconnects. A session log fault cancels pending approvals and closes the affected conversation's terminals. Session deletion, plugin or provider unload, and harness shutdown also drain affected resources. Changing which scoped Process provider opens new terminals leaves existing terminals with their original provider. The owning conversation alone can access its IDs. Terminal state is process-local and disappears on restart. Shells, REPLs and line-oriented debuggers are the intended interactive workflows.

## Approvals

Standard mode asks before a recognized dangerous command. Detection handles simple literal commands and options, including selected recursive removal, Git and disk operations. It is an accident-prevention heuristic. **Allow for session** remembers the exact interpreter, working directory and command in the conversation. Full access runs commands without approval. Read-only conversations and their descendants cannot execute Shell or terminal tools.

In Standard mode, each terminal needs its own explicit grant to run programs interactively. **Revoke Shell approvals** clears remembered command grants and closes terminals opened with explicit approval. A terminal opened under Full access closes if it loses that access. Read-only closes all affected terminals. See [the security model](../../SECURITY.md).
