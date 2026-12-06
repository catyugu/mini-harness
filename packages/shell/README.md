# Shell

Shell contributes the `shell` tool and its command-result renderer. It owns workspace command construction, command timeout and output capture. [Process Execution](../process-execution/README.md) owns the child process.

## Activation and configuration

Shell is enabled by default in the base Profile and can be disabled in Settings → Built-in plugins. Commands use the host environment, working directory and network with your user permissions. Standard mode requests approval for detected dangerous commands and denies them if approval expires. Full access skips the detection; read-only conversations and descendants cannot use Shell. Detection is heuristic accident prevention, not a sandbox or protection against arbitrary programs. See [SECURITY.md](../../SECURITY.md).

Choose **Allow once** to authorize one invocation, **Allow for session** to remember the exact command and working directory in the current conversation, or **Deny** to refuse it. The allowlist is in memory: it is not inherited by children or exported, and ends on session deletion, Shell unload or harness restart. Choose **Clear approved commands** in the composer controls to revoke the current conversation's remembered grants. Revocation does not stop already running commands. Full access does not add grants to the allowlist. If the conversation log becomes unavailable, Shell cancels pending approvals for that conversation.

The [configuration schema](src/manifest.ts) defines:

| Setting             | Behavior                                                                           |
| ------------------- | ---------------------------------------------------------------------------------- |
| `timeoutMs`         | Default command timeout in milliseconds (120000).                                  |
| `approvalTimeoutMs` | Time to wait for dangerous-command approval before denial (300000).                |
| `maxOutputBytes`    | Maximum captured bytes per stream (64000). Remaining bytes go to a temporary file. |

The `shell` tool accepts a nonempty `command` and an optional `timeoutMs` override, including when invoked independently through `start_background`. For long builds or tests, an agent can submit:

```json
{ "tool": "shell", "arguments": { "command": "pnpm run build", "timeoutMs": 600000 } }
```

Shell uses `/bin/sh` on POSIX or `cmd.exe` on Windows. On Windows, each command selects code page 65001 and sets `PYTHONIOENCODING=utf-8` in its environment. Programs that ignore these settings must be configured to emit UTF-8 themselves. Use the optional `attachmentIds` array to select committed uploads for a command. `MINI_HARNESS_ATTACHMENTS` points to a temporary directory containing those copies, with filenames matching their lowercase SHA-256 IDs. Shell removes the directory when the command settles. A missing or corrupt requested upload prevents the command from starting. The selected scoped `harnessProcess` provider determines how a command runs; there is no built-in isolation layer.

## Danger detection

Standard mode recognizes simple literal command names and options for recursive removal, destructive Git operations, disk operations and shutdown. Quoted text, command arguments and common help/dry-run options are distinguished from executable commands. Complex shell syntax (including substitutions, groups, redirections beyond the first simple command and here-documents), expanded variables, aliases and arbitrary script bodies are outside the detector's scope. Only a simple literal PowerShell Remove-Item invocation is recognized. Unrecognized commands run normally; this is not an execution boundary.

## Output and lifetime

Shell decodes stdout and stderr as UTF-8 streams, retaining up to the configured byte limit independently for each stream without splitting a Unicode character. The remaining text is saved as UTF-8 in separate files under the system temporary directory. Invalid UTF-8 is represented by replacement characters. The result exposes `stdoutOverflow` and `stderrOverflow` paths when applicable. Output limits do not terminate the command. Temporary files remain available for inspection until removed by the user or system temporary-file cleanup.

Foreground calls follow their caller's signal. Independent tasks stream output through their task channels and retain compact process status and overflow paths in the task result. Timeout, cancellation or plugin unload terminates the process through the Process Execution provider. Shell invalidates the workspace file projection after execution.

[Shell integration tests](../../test/system/shell.test.ts) cover tool permissions, native execution and independent calls. [Command tests](tests/command.test.ts) cover cancellation, timeouts, Unicode and overflow files. [Process tests](../process-execution/tests/execution.test.ts) cover concurrent streams.

The pending Shell approvals are the source of the conversation’s waiting-for-user indicator.
