# Process

Process owns subprocess and native terminal creation, I/O and termination. Callers supply executable paths, arguments, working directories and environments. [Shell](../shell/README.md) interprets commands and owns conversation-level terminal IDs and output limits.

## SDK

Import [`mini-harness/process`](src/api.ts) and inject `harnessProcess`.

- `start(command, signal?)` returns writable stdin, independent readable stdout and stderr, and `finished`. Consume both output streams concurrently and end stdin when input is complete. Direct executable and stream access also supports clients using stdio protocols.
- When the provider's optional `terminal` capability is available, `terminal.startTerminal(command, signal?)` returns a native PTY with one UTF-8 output stream, `write`, `interrupt`, `resize`, `terminate` and `finished`. Drain the output as the process runs. Interrupt sends Ctrl+C through the terminal. Interactive programs in raw input mode decide how to handle it.

In both APIs, supplying `env` replaces the inherited environment. `finished` settles after I/O closes and returns the exit code or signal. Pipe spawn errors reject. The [Process preview example](../../docs/examples/process-preview/plugin.ts) replaces the scoped provider for ordinary processes.

## Lifetime and installation

The base Profile mounts the provider as `process`. Its Fiber aborts and drains owned processes on unload. Caller signals can shorten resource lifetime. Ordinary process cancellation terminates its process group on POSIX or uses Windows tree termination. Terminal termination closes the PTY and its attached programs on Windows. On POSIX it signals the Shell's descendants across job-control process groups and terminates the Shell. Deliberately detached processes can outlive the terminal.

PTY loads on demand from the optional `@lydell/node-pty` distribution of node-pty. It ships native binaries for Linux, macOS and Windows on x64 and arm64. Windows uses the ConPTY runtime shipped with the dependency. [Upstream platform and installation details](https://github.com/lydell/node-pty).
