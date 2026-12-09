# Terminal

Terminal contributes the `shell` tool and the persistent `terminal_*` tools. It owns interpreter selection, command output capture and conversation terminal IDs. [Process](../process/README.md) owns the native resources.

Both surfaces come from one plugin, so they share the interpreter table, the working directory, the output limit and the optional Approval policy. **Plugins → Terminal** configures the default interpreter, per-interpreter executable paths, the command timeout and the output byte limit. Disabling the entry removes both surfaces and drains the terminals it started.

The `terminal-web` adapter serves interpreter discovery and contributes tool cards and settings. Command completion and coalesced terminal activity emit `workspace/files-changed`.

## One-shot commands

The platform default is CMD on Windows and `sh` on POSIX. Terminal discovers executable interpreters on the host, including Bash, PowerShell 7 (`pwsh`) and Windows PowerShell where installed. The tool lists what it found. Pass the optional `shell` argument to select an interpreter explicitly. An unavailable interpreter produces an error. Each interpreter's setting shows the detected executable; type a path there to use a different file for that interpreter. A configured path that does not resolve makes that interpreter unavailable instead of choosing another one.

[`dialects.ts`](src/server/dialects.ts) holds one entry per interpreter: its title, the candidates it searches, and the arguments for a one-shot command or a terminal. Discovery, the tool schema, the Settings list and terminal support all derive from that table, so supporting another interpreter is one entry there, not a separate plugin. Registering interpreters at runtime is not supported: the Settings list and the configured default are resolved when the plugin loads.

Commands run in the conversation's working directory (workspace root or application startup directory) and inherit the host environment. Terminal decodes stdout and stderr independently and puts decoded UTF-8 output beyond the per-stream limit in temporary files. Results expose `stdoutOverflow` and `stderrOverflow` for those files. On Windows, CMD switches to code page 65001 and Terminal configures Python output as UTF-8. PowerShell also configures its console output for UTF-8. On Windows, each pipe emits ASCII immediately and buffers its first non-ASCII line (up to 259 bytes or until exit) to select UTF-8 or the host ANSI code page when supported. The selection is fixed for the stream; if the code page cannot be determined or is unsupported, UTF-8 is used. Ambiguous or mixed encodings cannot be identified reliably. Programs that ignore their interpreter's encoding may still need explicit configuration.

Foreground calls follow their invocation signal and timeout. Use [Background](../../background/README.md)'s `start_background` for independent work. Both paths use the same command tool and request a workspace file refresh after execution.

## Persistent terminals

The terminal tools use the default interpreter and the same working directory and output limit as the command tool. Open a terminal with `terminal_open`, which returns an ID and revision 0. Read the first prompt before sending input. Send raw text with `terminal_send`, using `\r` for Enter. A send observes output newer than its own write, so it needs no revision. `terminal_read` takes the revision returned by the previous read to wait for newer output, and returns the current screen without one. Write `\x03` to interrupt the foreground program. `terminal_list` reports the conversation's terminals and `terminal_close` releases one.

The terminal tools follow the resources they can act on. `terminal_open` is listed while this conversation has a provider that can start a terminal. `terminal_list` is listed when the conversation can create a terminal or already owns one. Every other terminal tool appears only while the conversation owns a terminal, so a provider without terminals hides the whole set instead of advertising tools with nothing to act on.

[`@xterm/headless`](https://github.com/xtermjs/xterm.js/tree/master/headless) renders the combined VT stream and answers protocol queries from the rendered state. Each read replaces the previous snapshot with the retained screen and history, including trailing spaces. It reports the parsing revision and sets `truncated` when text exceeds `maxOutputBytes`. The byte limit also determines the number of scrollback rows. Grid and history sizes are bounded in rows, and memory use can vary with cell contents.

Reads distinguish new output, wait timeout and terminal exit. Cancelling a wait leaves the terminal and any written input in place. Input and output request a workspace file refresh, with bursts coalesced into one refresh per window.

A conversation can hold up to eight running or exited terminals. An exited terminal releases its native process and retains its final output until closed. Failures while consuming output, sending protocol replies or releasing the process close the terminal and discard its screen. Any pending reads or sends waiting for output report that the terminal closed. Terminals survive Runs and browser disconnects. A session log fault cancels pending approvals and closes the affected conversation's terminals. Session deletion, plugin or provider unload, and harness shutdown also drain affected resources. Changing which scoped Process provider opens new terminals leaves existing terminals with their original provider. The owning conversation alone can access its IDs. Terminal state is process-local and disappears on restart. Shells, REPLs and line-oriented debuggers are the intended interactive workflows.

## Approvals

Terminal requests [Approval](approval/README.md) when that plugin is enabled for recognized dangerous one-shot commands and for opening interactive terminals. The heuristic is accident prevention, not containment. Command grant keys include the exact interpreter, working directory and command; terminal opening uses a single provider-owned key for that conversation. Terminal grants cover all subsequent interactive input. Changing approval mode to Standard or re-enabling Approval in Standard mode closes automatically approved terminals; Read-only closes affected terminals. Disabling Approval removes confirmation prompts without disabling Terminal. Tool admission is enforced by Tools, independently of approval mode. See [the security model](../../../SECURITY.md).
