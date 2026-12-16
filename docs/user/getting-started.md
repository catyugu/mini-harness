# Using mini-harness

## Install and start

Requires Node.js 22.19 or later, with npm available for plugin installation. CI builds and runs Node.js 22 and 24 tests on Windows, Linux and macOS. The public alpha may introduce breaking changes to package exports, configuration and persisted data.

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

On macOS, automatic shell selection uses `sh`. Choose Zsh in the Terminal plugin settings for Zsh syntax. Start mini-harness from a terminal where your tools are on `PATH`, including Homebrew tools. If macOS denies access to a workspace, check Files and Folders permissions for the launching terminal in System Settings → Privacy & Security.

Use the same install command to update to the latest alpha. To uninstall, stop the instance and run `npm uninstall -g @catyugu/mini-harness`. Your application home is not removed by npm.

Open the URL printed by the detached command. If that terminal is gone, `mini-harness status` prints the same address, credential included. Foreground startup (`mini-harness web`) opens the browser automatically; `--no-open` keeps it closed. The server listens on `127.0.0.1`, and the browser keeps the access token in tab storage. For a source checkout, follow the [development guide](../development.md).

Configuration and conversation data live in `~/.mini-harness`, or the directory selected by `MINI_HARNESS_HOME`. One process owns that directory at a time. Select the Web [Profile](../profiles.md) explicitly to start the browser interface.

| Command                                   | Effect                                                               |
| ----------------------------------------- | -------------------------------------------------------------------- |
| `mini-harness web --cwd /path/to/project` | Use a working directory for unbound conversations and tools          |
| `mini-harness web --port 3838`            | Use a different Web port                                             |
| `mini-harness web --detached`             | Start Web independently of the current terminal                      |
| `mini-harness status`                     | Show the running instance's phase, Profile, PID and openable address |
| `mini-harness stop`                       | Stop the instance                                                    |

`status` and `stop` are Home-level commands; use them without a Profile name.

Every restart generates a new Web credential. To reconnect an open tab, open the new launch URL from `mini-harness status`. Closing the terminal does not stop a detached instance.

To run one prompt without a browser, use `mini-harness headless --prompt 'Summarize this workspace'`. Headless uses configured providers and remembers its model selection separately from Web. See [Headless](../../packages/app/headless/README.md).

## Configure a model and workspace

Open **Settings → Model** to add a built-in provider or a custom API endpoint. Add models manually or use **Fetch available models** before saving. For built-in providers, **Restore default models** restores the adapter catalog when you save. Credential status reports local configuration; the provider validates access when a request is made. Choose a configured model under the message input. Sending a main conversation message remembers the actual model across navigation and restarts; child agents keep their own selected or inherited model.

Use **Workspaces** in the sidebar to register local directories. You can browse or start conversations in one workspace while conversations elsewhere keep running. Removing a workspace permanently deletes its conversation trees and histories while preserving the project directory and files.

When no workspace is registered, mini-harness creates and registers `<application home>/default-workspace` as the first workspace; add other directories or remove it in the sidebar. Later starts keep the saved workspace list. `--cwd` does not add a workspace: it selects the working directory for conversations without one.

The workspace panel has separate **Workspace files** and **Git changes** entries. Browse folders, preview resources, inspect changes and open paths written by the current turn. Each workspace keeps its panel visibility, tabs and selected tab across conversation switches and browser reloads. Draft attachment previews last until the current page unloads.

## Send messages and attachments

A new conversation stays a draft until its first send. Paste images, drop files, choose the attachment button or type `/file` to add uploads. A message accepts up to 8 files, 6 MiB each and 12 MiB total. Models receive an ordered attachment index; supported images are also sent in upload order. Other files are read on demand using their actual stored paths, which the model can access through ordinary file and terminal tools. File and terminal tools use the startup directory when a conversation has no workspace. Uploads belong to the conversation and are deleted with it.

Use `@` to reference a workspace file without copying it, and `/` to discover skills and commands. Click an attachment or workspace reference to preview it. Reference text remains in the message; a workspace reference opens the current file rather than a stored snapshot.

Choose **Steer**, **Interrupt**, or **Queue** in **Settings → General → Message sending mode**. The setting applies to newly accepted user messages. Steer appears immediately in the conversation and delivers at the next complete model/tool-batch boundary, before ordinary events. Interrupt cancels the current response and continues with the new message after cleanup. Queue waits for the current response to finish. **Clear Queue** preserves steering inputs. **Stop response** cancels pending steering and pauses automatic delivery; other queued messages remain available and can be cancelled individually.

While a response runs, an empty composer shows **Stop response**. Text or attachments replace it with **Send**; Enter sends and never stops a response. The sidebar shows a spinner for active work and an amber dot when user action is needed. Green and red dots identify unseen completed or failed results; they clear when the result is visible. Explicit cancellation does not create an unread notification.

Separate **Tasks** and **Subagents** counts beside the working directory open independent popovers. Subagents links directly to each child conversation and shows its latest Run status; Tasks groups background tools into running and finished jobs. Each entry is hidden when its own list is empty. Expand a job to inspect its actual input and retained output, or cancel running work. Clear hides finished jobs from the current panel without deleting history. Agent and task notifications appear as compact, collapsed conversation records rather than user messages.

Refreshing, disconnecting or switching conversations leaves runs active. Reopen a conversation to reconnect, or choose **Stop** to cancel that run and its inline work. Independently owned child conversations continue. Restart marks unfinished work interrupted and never retries unknown tool outcomes automatically. Durable pending input resumes unless the conversation is paused; already delivered messages are not repeated.

## Continue a task

In a new or existing conversation, open **Auto continue** beside the attachment controls. Until you choose a mode, the conversation uses the default in **Plugins → Auto continue** (initially **Recovery only**). It can recover a temporary provider failure, truncated or silent response, detected repetition or recent host interruption. Authentication failures, permanent limits and unclassified errors need your attention.

**Autonomous loop** also asks the model to check unfinished work after a successful answer. By default it ends at a standalone `[DONE]` line or after 20 follow-ups. Each follow-up can incur additional model charges. Choose **Off** for this conversation or disable the plugin in **Settings → Built-in plugins**.

Sending your own message takes priority. An unanswered question or pending approval blocks automatic continuation. Review external changes when a tool outcome is unknown. Child recovery is off by default. See [policy and limits](../../packages/auto-continue/README.md).

## Answer questions and review approvals

Open the question pane above the message box to choose answers. Recommended choices are marked in the original option order. Use **Add a custom answer** to enter your own response. **Use recommended** or **Skip all** answers the entire batch in one step. You can still send messages during the wait. Queue and Steer deliver at their usual boundaries, while Interrupt cancels the current response. When the countdown ends, you can still answer the question. The pane and your draft stay available on the question's branch, and the original tool row shows the submitted answers. Adjust the wait in the Questions plugin settings.

A tool approval takes over the message box until every approval is settled. Review the command or terminal request and choose a decision, or use **Stop response** to cancel the Run. During approval, the server declines new user messages and answers. Background and subagent events remain visible in the timeline, and model delivery resumes when the approvals clear. Your message, attachments and answer drafts stay in place. The default approval deadline is 30 seconds and expiry denies the request.

## Manage conversation history and child agents

Search or rename conversations, copy messages, retry errors, and edit/resend a persisted user message. You can edit a previous message while the response continues. Submitting the edit cancels the existing Run, waits for cleanup and starts a new active branch; exports retain every branch. Retry continues an accepted failed Run without repeating the original input. The status row below the composer shows run statistics, token usage and current context. Use the composer context settings to override Plugins → Context Management, including before the first message. Open the context usage statistic to inspect the input budget. Send `/compact` to compact the conversation. Expand a completed checkpoint row to inspect its summary. Surrounding whitespace does not affect standalone composer commands. Compaction keeps a checkpoint and recent context while preserving visible history and message identities.

With Subagents enabled, ask the model to spawn a child for a fresh task or fork a child that needs the prior conversation. Child conversations can exchange messages with others in the same tree. A child reports its initial Run's outcome to its direct parent and stays available for follow-up work. **Plugins → Subagents** controls maximum depth, concurrency and which configured models the agent can choose. Children inherit their direct parent's model unless the agent chooses an authorized alternative. See [Subagents](../../packages/subagents/README.md) for the tools and settings.

Expand the conversation tree to view descendants. Use checkboxes for bulk export or permanent deletion; selecting a parent includes its descendants. Stop active conversations before exporting. Exports contain metadata, the complete native JSONL histories and original attachments. Deletion drains affected work and removes the selected trees and their owned files. There is no archive state.

## Enable tools and set permissions

Use **Settings → Built-in plugins** for the feature switches selected by the Profile. The Plugins page lists all entries, including local plugins and built-in infrastructure, and offers configuration views and explicitly selected switches. Edits that would remove a required capability are rejected. Session helper supplies message copy and edit/resend actions. Tool availability updates at the next model turn. Unloading a tool revokes its outstanding invocations while unrelated work can continue.

The tool-access icon on the left side of the composer opens **Normal** and **Read-only** choices. Read-only excludes tools requiring normal access and restricts descendants. The adjacent shield icon opens the independent approval mode: **Ask when needed** or **Full trust**. Full trust never overrides read-only access.

Tool access and approval mode persist per conversation and are copied to forks, independently of active work. A subagent conversation follows the approval mode of the conversation that created it until it records its own. Set the default approval mode for new conversations and the timeout in **Plugins → Terminal**, below the interpreter and execution limits. Turn Terminal on or off in **Settings → Built-in plugins**. In Ask when needed mode, Terminal requests approval for detected dangerous commands and for opening interactive terminals. Read-only closes active terminals. See [Terminal](../../packages/system/terminal/README.md), [Approval](../../packages/system/terminal/approval/README.md), and [the security model](../../SECURITY.md).

## Load skills and instructions

Place a skill in a directory containing `SKILL.md`, then use `/skill:name` to attach it to a message. Models can also call `load_skill` while Skills is enabled. Roots are listed below from lowest to highest priority; a valid higher-priority skill replaces the same name:

1. `~/.agents/skills/`
2. `~/.mini-harness/skills/` or `$MINI_HARNESS_HOME/skills/`
3. `<working-directory>/.agents/skills/`
4. `<working-directory>/.mini-harness/skills/`

Skill directories and instruction files may be links to locations outside the workspace. The agent can use `read` and `ls` with explicit paths to reach referenced resources. Review their targets and instructions before loading them. Native prompts also read regular, unlinked `AGENTS.md` files in the configuration directory and workspace root. Reads and discovery are bounded; see [Skills](../../packages/skills/README.md) for the file format and limits.

## Customize configuration

Settings and Plugins edit the selected Profile's user layer. For custom startup, plugin installation, YAML overrides and separate compositions, use the [Profile reference](../profiles.md). The [configuration map](../configuration.md) identifies the owner of model credentials, plugin settings, workspace roots and conversation data. Developers can start with the [plugin cookbook](../cookbook/creating-a-plugin.md).
