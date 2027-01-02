# Using mini-harness

English | [中文](getting-started.zh.md)

Use Node.js 22.19 or later and npm. The alpha can change public imports, configuration and stored data. Read the [security model](../../SECURITY.md): commands and plugins run with your operating-system permissions.

## Start and stop

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

Open the private URL printed by the host. Each instance has its own credential, valid until it stops. Instances may share the same Home (`~/.mini-harness` or `MINI_HARNESS_HOME`); do not share their URLs or raw status output. Run these commands from an environment where your tools are on `PATH`:

| Command                                       | Effect                                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `mini-harness web`                            | Run in the foreground and open the browser                                                                             |
| `mini-harness web --no-open --port 3838`      | Listen on a chosen port without opening a tab                                                                          |
| `mini-harness web --cwd ./project --detached` | Run independently; use this directory for unbound conversations, not as a new workspace                                |
| `mini-harness status [instance-id]`           | List this Home’s instance IDs, Profiles, PIDs, phases and private addresses, or show one instance                      |
| `mini-harness stop [instance-id]`             | Stop one instance. Without an ID, stop the sole instance, do nothing if none, or list candidates and refuse if several |
| `mini-harness headless --help`                | Inspect one-prompt operation without a browser                                                                         |

Run `mini-harness web --port 0` twice to open independent instances with different free ports. They can use the same Profile alongside Headless. A fixed port in use blocks only the new listener. Each session can have one writer: close its owner before continuing it elsewhere. Use the same `MINI_HARNESS_HOME` for control. If verification fails, check Home ownership and retry after startup or shutdown. Do not delete live control files or leases.

Closing the terminal does not stop a detached instance. **Stop all instances with their original CLI before upgrading**: this version cannot control an older process. Stop all instances in the Home before plugin package operations, template replacement or uninstall. Repeat the install command to update or run `npm uninstall -g @catyugu/mini-harness` to remove the package. npm leaves your Home intact. When upgrading from an npm-managed Profile, [migrate its dependencies to pnpm](../profiles.md) without replacing the Profile or its patches. Inspect a Profile with `mini-harness web --dump-config`; only explicit `--replace-profile` replaces its directory.

## First conversation

1. In **Settings → Model**, configure a [provider](../../packages/model/provider-pi/README.md), add or fetch models and save. Local credential status is not a successful API request. Pick a configured model below the composer. For a local exercise without credentials, try the [echo example](../../examples/model-provider/README.md).
2. Register a project in the sidebar or use the initial `default-workspace`. **Removing a workspace permanently deletes its conversation trees, not the project directory.** Workspace files and Git changes are separate panel entries.
3. Send the first message to create a conversation. Dropping, pasting or choosing a file, including through `/file`, starts [uploading](../../packages/attachments/attachments/README.md) immediately. Cancel, retry or remove each file separately. There is no per-message count or size limit; files must finish before sending. Use `@` for a live workspace path, not a stored copy.

## Send, stop or compact

Choose the sending mode under General. Steer shows the input now and delivers it after a complete model response and tool batch. Interrupt cancels the current Run and delivers after cleanup. Queue waits for the next Run. Switching conversations or closing the browser does not cancel server work.

With an empty composer, **Stop** cancels the active task. With text or attachments, **Send** replaces it. Enter sends, never stops. Stopping an Agent Run cancels foreground work and pending Steer, and **pauses the Inbox**. Queued messages remain; a new user message can resume delivery. Independent child conversations continue. Stopping a manual `/compact` cancels only that compaction task and does **not** pause the Inbox. [Context management](../../packages/context/context-management/README.md) preserves the original history.

**Tasks** shows background work; **Subagents** opens child conversations. [Auto continue](../../packages/auto-continue/README.md) defaults to recovery only. Autonomous loop may incur model charges; by default it stops at a standalone `[DONE]` line or after 20 follow-ups. Check interrupted tool outcomes before retrying.

## Questions, approvals and permissions

[Questions](../../packages/questions/README.md) allow a custom answer or a skip. You can keep typing and sending while the model waits; the question remains answerable after its wait expires. A pending approval instead blocks new input and delivery. Review the command in the header, decide or choose **Stop**. Expired or denied operations do not run. Drafts remain available.

Read-only restricts tools for this conversation and its descendants. The shield controls approval separately: Full trust never overrides Read-only. **Plugins → Terminal** sets the interpreter, limits, default approval mode and timeout. macOS uses `sh` by default; select Zsh for its syntax. Check the launching terminal's folder permissions if access fails.

## Manage history and extensions

Editing a saved user message creates a new branch after stopping any current Run. Forking copies history into an independent conversation. Retry resumes a delivered failure without duplicating the user message. Stop active work before export. Export and permanent deletion include owned descendants. See [Sessions](../../packages/session/sessions/README.md).

**Settings → Built-in plugins** lists built-ins and shows switches selected by the Profile. **Plugins** manages configurable built-ins and external entries. Use `/skill:name` to invoke a reviewed [skill](../../packages/skills/skills/README.md). To learn the installed plugin API, ask for `documentation` at `en/cookbook/adding-a-tool` or `zh/cookbook/adding-a-tool`. See [configuration](../configuration.md) and [Profiles](../profiles.md).
