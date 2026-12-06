# Process

Process owns subprocess and native terminal creation, I/O and termination. Callers supply executable paths, arguments, working directories and environments. [Shell](../shell/README.md) interprets commands and owns conversation-level terminal IDs and output limits.

## SDK

Import [`mini-harness/process`](src/api.ts) and inject `harnessProcess`.

- `start(command, signal?)` returns writable stdin, independent readable stdout and stderr, and `finished`. Consume both output streams concurrently and end stdin when input is complete. Direct executable and stream access also supports clients using stdio protocols.
- When the provider's optional `terminal` capability is available, `terminal.startTerminal(command, signal?)` returns a native PTY with one UTF-8 output stream, `write`, `interrupt`, `resize`, `terminate` and `finished`. Drain the output as the process runs. Interrupt sends Ctrl+C through the terminal. Interactive programs in raw input mode decide how to handle it.

In both APIs, supplying `env` replaces the inherited environment. `finished` settles after I/O closes and returns the exit code or signal. Pipe spawn errors reject. The [Process preview example](../../docs/examples/process-preview/plugin.ts) replaces the scoped provider for ordinary processes.

## Lifetime and installation

The base Profile mounts the provider as `process`. Its Fiber aborts and drains owned processes on unload. Caller signals can shorten resource lifetime. Ordinary process cancellation terminates its process group on POSIX or uses Windows tree termination. Windows terminal termination closes the pseudoconsole and its attached jobs.

On POSIX, explicit termination takes a snapshot of the shell's descendant processes across job-control groups, signals those jobs and terminates the shell. Jobs that detach, are reparented or start after the snapshot can survive. On natural shell exit, remaining jobs depend on the shell and OS hangup behavior.

The shipped provider always supplies PTY through its required `@lydell/node-pty` dependency. A standard npm install selects the prebuilt binary for Linux, macOS or Windows on x64 or arm64. Keep optional _transitive_ dependencies enabled so npm installs that binary. The provider loads it on the first terminal start and surfaces any installation error. Windows uses the ConPTY runtime shipped with the dependency. [Upstream platform and installation details](https://github.com/lydell/node-pty).
