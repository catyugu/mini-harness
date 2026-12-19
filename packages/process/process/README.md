# Process

English | [中文](README.zh.md)

Import process contracts and the bounded wait helper `timedOut(work, ms)` from `@catyugu/mini-harness/process`. The [native provider](../native-process/README.md) supplies the port; inject `harnessProcess` for native processes and terminals. Supply an executable, arguments and working directory. An explicit `env` replaces the inherited environment. [Terminal](../../terminal/terminal/README.md) owns interpreter selection, output limits and conversation IDs.

## Exit is not release

- `start(command, signal?)` returns a writable input and independent output and error streams. Drain both concurrently and end input. `finished` reports direct exit. Await `waitForExit()` to confirm the managed range is empty and I/O released. Cancelling just that wait returns false. `outputComplete` distinguishes EOF from a forced drain. Startup and termination errors reject rather than inventing an exit status.
- Optional `startTerminal(command, signal?)` returns a fixed-size PTY with a combined UTF-8 stream. Drain it while the process runs. `write` returns false when input has closed. PTY `finished` includes I/O release on success; termination failure rejects while the provider continues native cleanup.

## Managed lifetime

The `process` Fiber cancels and drains its resources on unload. Direct exit or cancellation cleans up remaining ordinary descendants. POSIX signals the process group with SIGTERM, then SIGKILL after a three-second grace if necessary. Processes leaving the group are outside this guarantee. Windows assigns the suspended process to a kill-on-close Job before resuming it and confirms the Job has no active members. Missing native Job support is a launch failure.

Pipe draining after exit is bounded to three seconds. Ordinary termination and I/O share a ten-second budget; an unconfirmed release reports failure, followed by bounded best-effort cleanup. PTY teardown is best effort: Windows ends the shell tree before closing ConPTY; POSIX enumerates descendants with `ps` and ends them from the leaves. This is not containment.

## Installation

Keep optional transitive dependencies enabled so `@lydell/node-pty` can select the platform binary. Windows also uses a private runner with the pinned Koffi binding. Its Job support requires Windows 10 or Server 2016 or later on x64 or arm64. The ConPTY release workaround belongs to the pinned native library, not the public API.
