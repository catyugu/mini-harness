# Process

Process owns subprocess and native terminal creation, I/O and termination. Callers supply executable paths, arguments, working directories and environments. [Terminal](../terminal/README.md) interprets commands and owns conversation-level terminal IDs and output limits.

## Exports

Import [`@catyugu/mini-harness/process`](src/index.ts) and inject `harnessProcess`.

- `start(command, signal?)` returns writable stdin, independent readable stdout and stderr, and `finished`. Consume both output streams concurrently and end stdin when input is complete. Direct executable and stream access also supports clients using stdio protocols.
- When the provider supplies the optional `startTerminal(command, signal?)` capability, it returns a native PTY with one UTF-8 output stream, `size`, `write`, `terminate` and `finished`. Drain the output as the process runs. Write `\x03` to interrupt the foreground program. `write` returns false once the native terminal stopped accepting input, which also covers a process that exited before its output was consumed. The terminal size is fixed when it starts because the harness never resizes one, and `size` reports it to the consumer.

In both APIs, supplying `env` replaces the inherited environment. On exit, `finished` resolves with the exit code or signal after I/O closes. Pipe spawn errors reject. A native terminal termination failure ends output and rejects `finished` without waiting for exit. Process continues to own the PTY until `node-pty` reports exit and the native I/O is released. On POSIX it closes the PTY master and hangs up the shell when signalling fails. On Windows it continues to observe ConPTY's output until exit, then releases the remaining handles. If the OS leaves the child alive, provider unload stops waiting for that native lifetime: a rejected `finished` releases it at once, and a terminal that has not reported exit five seconds after termination is abandoned and logged. The [Process preview example](../../../docs/examples/process-preview/src/plugin.ts) replaces the scoped provider for ordinary processes.

## Lifetime and termination

The base Profile mounts the provider as `process`. Its Fiber aborts and drains owned processes on unload. Caller signals can shorten resource lifetime. Ordinary process cancellation terminates its process group on POSIX or uses Windows tree termination. Windows terminal termination kills the shell's process tree and then closes the pseudoconsole. The order matters: a job that `start /b` detached stays attached to the pseudoconsole after its shell dies, keeps that pseudoconsole open and therefore hides the terminal's exit.

On POSIX, ending a terminal lists the shell's descendants, signals them from the leaves up and then terminates the shell. The listing is required because job control puts every job in its own process group and the kernel signals only the foreground group when the session leader exits, so a background job would otherwise outlive its terminal. The listing is a snapshot: a job that detaches, is reparented or starts during the sweep survives, and a host without `ps` loses only the shell. Terminal termination is therefore best-effort cleanup of what a terminal started, not containment.

## Installation

The shipped provider always supplies PTY through its required `@lydell/node-pty` dependency. A standard npm install selects the prebuilt binary for Linux, macOS or Windows on x64 or arm64. Keep optional _transitive_ dependencies enabled so npm installs that binary. The provider loads it on the first terminal start and surfaces any installation error. [Upstream platform and installation details](https://github.com/lydell/node-pty).

## Windows ConPTY release

With the bundled `conpty.dll`, node-pty 1.2.0-beta.18 reports terminal exit before it releases its input socket and conout worker thread, and those handles keep the Node.js event loop alive. [`conpty.ts`](src/conpty.ts) releases them through the agent's private fields, which the pinned dependency makes stable. Both waits are bounded, so a handle the worker never closes stops blocking provider unload instead of holding it open forever. Delete that module, and the `useConptyDll` option it serves, once an upstream release disposes those handles on exit.
