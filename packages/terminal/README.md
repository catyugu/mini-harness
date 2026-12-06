# Terminal

Terminal contributes the `shell` tool and the persistent `terminal_*` tools. It owns interpreter selection, Shell approvals, command output capture and conversation terminal IDs. [Process](../process/README.md) owns the native resources.

Both surfaces come from one plugin, so they share the interpreter table, the workspace, the output limit and the approval boundary. **Settings → Built-in plugins → Terminal** configures the default interpreter, per-interpreter executable paths, the command timeout, the approval timeout and the byte limit per output stream. Disabling the entry removes both surfaces and drains the terminals it started.

## One-shot commands

The platform default is CMD on Windows and `sh` on POSIX. Terminal discovers executable interpreters on the host, including Bash, PowerShell 7 (`pwsh`) and Windows PowerShell where installed. The tool lists what it found. Pass the optional `shell` argument to select an interpreter explicitly. An unavailable interpreter produces an error. Each interpreter's setting shows the detected executable; type a path there to use a different file for that interpreter. A configured path that does not resolve makes that interpreter unavailable instead of choosing another one.

[`dialects.ts`](src/server/dialects.ts) holds one entry per interpreter: its title, the candidates it searches, and the arguments for a one-shot command or a terminal. Discovery, the tool schema, the Settings list and terminal support all derive from that table, so supporting another interpreter is one entry there, not a separate plugin. Registering interpreters at runtime is not supported: the Settings list and the configured default are resolved when the plugin loads.

Commands run in the conversation's workspace and inherit the host environment. For uploads, pass `attachmentIds`. Copies are available under `MINI_HARNESS_ATTACHMENTS` during execution. Terminal decodes stdout and stderr independently as UTF-8 and puts output beyond the per-stream limit in temporary files. Results expose `stdoutOverflow` and `stderrOverflow` for those files. On Windows, CMD switches to code page 65001 and Terminal configures Python output as UTF-8. PowerShell also configures its console output for UTF-8. Programs that ignore their interpreter's encoding may need explicit configuration.

Foreground calls follow their invocation signal and timeout. Use [Background](../background/README.md)'s `start_background` for independent work. Both paths use the same command tool and invalidate the workspace file view after execution.

## Persistent terminals

The terminal tools use the default interpreter and the same workspace and output limit as the command tool. Open a terminal with `terminal_open`, which returns an ID and revision 0. Read the first prompt before sending input. Send raw text with `terminal_send`, using `\r` for Enter. Pass the revision returned by the previous read to wait for newer output, and write `\x03` to interrupt the foreground program. `terminal_list` reports the conversation's terminals and `terminal_close` releases one.

The terminal tools follow the resources they can act on. `terminal_open` is listed while this conversation has a workspace and a provider that can start a terminal. `terminal_list` is listed when the conversation can create a terminal or already owns one. Every other terminal tool appears only while the conversation owns a terminal, so a provider without terminals hides the whole set instead of advertising tools with nothing to act on.

The terminal is a screen, not a log. Both output streams are one VT stream that [`@xterm/headless`](https://github.com/xtermjs/xterm.js/tree/master/headless) renders into a cursor-aware grid, so an in-place repaint or an erased line never appears as repeated text. A read projects the retained screen and history to text, replaces the previous text instead of extending it, and reports the revision it belongs to; a snapshot cut by `maxOutputBytes` sets `truncated`. The headless terminal also answers protocol queries, such as the cursor position, with its real state. Full-screen applications work as far as the headless terminal supports them. Reads distinguish output, wait timeout and terminal exit. Writing input or receiving output invalidates the workspace file view, because a command can change files long after `terminal_send` returned. That activity is only a hint that files may have changed, so a burst of output collapses into one refresh per window instead of one per chunk, and the last activity still refreshes the view. Input may still be running when a wait ends. Cancelling the wait leaves the terminal and already-written input in place.

`maxOutputBytes` bounds one text snapshot, and it also decides how many history rows the screen keeps. Memory per terminal is the fixed grid plus that history rather than an exact byte cap, and a read never returns more than the budget.

The headless terminal is a pure-JavaScript dependency of the shipped package and needs no native build.

A conversation can hold up to eight running or exited terminals. An exited terminal releases its native process and retains its final output until closed. Terminals survive Runs and browser disconnects. A session log fault cancels pending approvals and closes the affected conversation's terminals. Session deletion, plugin or provider unload, and harness shutdown also drain affected resources. Changing which scoped Process provider opens new terminals leaves existing terminals with their original provider. The owning conversation alone can access its IDs. Terminal state is process-local and disappears on restart. Shells, REPLs and line-oriented debuggers are the intended interactive workflows.

## Approvals

Standard mode asks before a recognized dangerous command. Detection handles simple literal commands and options, including selected recursive removal, Git and disk operations. It is an accident-prevention heuristic. **Allow for session** remembers the exact interpreter, working directory and command in the conversation. Full access runs commands without approval. Read-only conversations and their descendants cannot execute commands or terminal tools.

In Standard mode, each terminal needs its own explicit grant to run programs interactively. The conversation is validated again right before the terminal starts, so a permission change during the approval prevents it from being created. **Revoke Shell approvals** clears remembered command grants and closes terminals opened with explicit approval. A terminal opened under Full access closes if it loses that access. Read-only closes all affected terminals. See [the security model](../../SECURITY.md).
