# Terminal

Terminal contributes the `shell` tool and the persistent `terminal_*` tools. It owns interpreter selection, Shell approvals, command output capture and conversation terminal IDs. [Process](../process/README.md) owns the native resources.

Both surfaces come from one plugin, so they share the interpreter table, the workspace, the output limit and the approval boundary. **Plugins → Terminal** configures the default interpreter, per-interpreter executable paths, the command timeout, the approval timeout and the output byte limit. Disabling the entry removes both surfaces and drains the terminals it started.

The `terminal-web` adapter consumes the Terminal service. It adds interpreter discovery and approval routes and publishes [`miniShellApprovals`](src/browser/approval-data.ts) for pending approvals and decisions. Its browser entry owns the approval data independently of the optional UI contributions for tool cards, approval controls and settings. Pending approvals emit `shell/approvals-changed` and a conversation waiting-state event. Command completion and coalesced terminal activity emit `workspace/files-changed`.

## One-shot commands

The platform default is CMD on Windows and `sh` on POSIX. Terminal discovers executable interpreters on the host, including Bash, PowerShell 7 (`pwsh`) and Windows PowerShell where installed. The tool lists what it found. Pass the optional `shell` argument to select an interpreter explicitly. An unavailable interpreter produces an error. Each interpreter's setting shows the detected executable; type a path there to use a different file for that interpreter. A configured path that does not resolve makes that interpreter unavailable instead of choosing another one.

[`dialects.ts`](src/server/dialects.ts) holds one entry per interpreter: its title, the candidates it searches, and the arguments for a one-shot command or a terminal. Discovery, the tool schema, the Settings list and terminal support all derive from that table, so supporting another interpreter is one entry there, not a separate plugin. Registering interpreters at runtime is not supported: the Settings list and the configured default are resolved when the plugin loads.

Commands run in the conversation's workspace and inherit the host environment. For uploads, pass `attachmentIds`. Copies are available under `MINI_HARNESS_ATTACHMENTS` during execution. Terminal decodes stdout and stderr independently as UTF-8 and puts output beyond the per-stream limit in temporary files. Results expose `stdoutOverflow` and `stderrOverflow` for those files. On Windows, CMD switches to code page 65001 and Terminal configures Python output as UTF-8. PowerShell also configures its console output for UTF-8. Programs that ignore their interpreter's encoding may need explicit configuration.

Foreground calls follow their invocation signal and timeout. Use [Background](../../background/README.md)'s `start_background` for independent work. Both paths use the same command tool and request a workspace file refresh after execution.

## Persistent terminals

The terminal tools use the default interpreter and the same workspace and output limit as the command tool. Open a terminal with `terminal_open`, which returns an ID and revision 0. Read the first prompt before sending input. Send raw text with `terminal_send`, using `\r` for Enter. A send observes output newer than its own write, so it needs no revision. `terminal_read` takes the revision returned by the previous read to wait for newer output, and returns the current screen without one. Write `\x03` to interrupt the foreground program. `terminal_list` reports the conversation's terminals and `terminal_close` releases one.

The terminal tools follow the resources they can act on. `terminal_open` is listed while this conversation has a workspace and a provider that can start a terminal. `terminal_list` is listed when the conversation can create a terminal or already owns one. Every other terminal tool appears only while the conversation owns a terminal, so a provider without terminals hides the whole set instead of advertising tools with nothing to act on.

[`@xterm/headless`](https://github.com/xtermjs/xterm.js/tree/master/headless) renders the combined VT stream and answers protocol queries from the rendered state. Each read replaces the previous snapshot with the retained screen and history, including trailing spaces. It reports the parsing revision and sets `truncated` when text exceeds `maxOutputBytes`. The byte limit also determines the number of scrollback rows. Grid and history sizes are bounded in rows, and memory use can vary with cell contents.

Reads distinguish new output, wait timeout and terminal exit. Cancelling a wait leaves the terminal and any written input in place. Input and output request a workspace file refresh, with bursts coalesced into one refresh per window.

A conversation can hold up to eight running or exited terminals. An exited terminal releases its native process and retains its final output until closed. Failures while consuming output, sending protocol replies or releasing the process close the terminal and discard its screen. Any pending reads or sends waiting for output report that the terminal closed. Terminals survive Runs and browser disconnects. A session log fault cancels pending approvals and closes the affected conversation's terminals. Session deletion, plugin or provider unload, and harness shutdown also drain affected resources. Changing which scoped Process provider opens new terminals leaves existing terminals with their original provider. The owning conversation alone can access its IDs. Terminal state is process-local and disappears on restart. Shells, REPLs and line-oriented debuggers are the intended interactive workflows.

## Approvals

Pending approvals replace the Web composer for that conversation. The deadline defaults to 30 seconds and expiry denies the request. Terminal supplies a scoped input restriction while any approval is pending. Conversation Execution rejects new user input and holds Inbox delivery, including newly enqueued plugin messages, until the restriction clears. Stop can still cancel the active Run.

Standard mode asks before a recognized dangerous command. Detection handles simple literal commands and options, including selected recursive removal, Git and disk operations. It is an accident-prevention heuristic. **Allow for session and forks** persists the exact interpreter, working directory and command. A later Fork copies the current grants, not the pending requests or one-time approvals. Full access runs commands without approval. Read-only conversations and their descendants cannot execute commands or terminal tools.

Standard mode asks for explicit approval to open an interactive terminal. **Allow once** applies to the requested terminal. **Allow for session and forks** covers this conversation's pending and future terminal requests, including after restart. Fresh child conversations need their own grants; forks inherit the current grants. Revocation affects this conversation only, not already-created independent forks. Full access can open terminals directly. Terminal grants cover interactive program execution, including future raw input to an open terminal.

The conversation's permissions are checked again before startup. **Revoke Shell approvals** clears remembered command and terminal grants and closes explicitly approved terminals. A terminal opened under Full access closes if it loses that access. Read-only closes all affected terminals. See [the security model](../../../SECURITY.md).
