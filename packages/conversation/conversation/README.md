# Conversation

Composes the conversation screen, navigation, editing drafts and user-visible history. It owns browser selection and interaction state, and projects Sessions and Conversation Execution into views. Sessions owns persistent conversations, branches and attachments; Conversation Execution owns execution admission and replay.

## State and composition

| Entry                  | Responsibility                                                          |
| ---------------------- | ----------------------------------------------------------------------- |
| `sessions-data`        | Session catalog, mutations, attachment reads and summaries.             |
| `selection`            | Active conversation, workspace and visit lifetime.                      |
| `run-projection`       | History snapshots, live Run replay and queue projection.                |
| `message-extensions`   | Message action and record renderer registrations.                       |
| `conversation`         | Default conversation frame and feedback.                                |
| `composer`             | Drafts and submission.                                                  |
| `composer-view`        | Default editor.                                                         |
| `sending-mode`         | Default and per-conversation input delivery strategy.                   |
| `history`              | Default message view.                                                   |
| `navigation`           | Conversation tree, search, rename, bulk selection, export and deletion. |
| `workspace-navigation` | Workspace badges.                                                       |
| `workspace-tabs`       | Synchronize Selection and Workspaces with Right Tabs.                   |
| `tool-policy-view`     | Default permission picker.                                              |
| `sending-mode-view`    | Default delivery controls and settings contribution.                    |

The `conversation-execution-web` adapter serves Run submission, status, cancellation, revision, branch, fork and queue routes. The `conversation-replay-web` adapter serves history snapshots and event streams. The `tool-policy-web` adapter serves permission routes and publishes `miniPermissions`, independently of its default view. Each uses committed domain changes for projection revisions.

[Sessions](../../session/sessions/README.md) provides the Session operations. [Conversation Execution](../conversation-execution/README.md) provides execution commands and replay. List summaries hint when a new Run needs to be observed. The current Run projection reads a history snapshot, follows its ordered replay, and reconciles history at settlement. Stop targets the Run ID shown in that projection. Selection changes abort the browser's obsolete requests and observation. Active server Runs continue independently. Input submission and branch selection share a per-session mutation guard in Run Projection. HTTP submissions must identify the displayed leaf or a live Run, and the server rejects stale targets. Run Projection owns history request and stream connection failures. It clears each on recovery or selection reset. Session summaries carry Session Log diagnostics and user waits.

**Default sending mode** edits `sending-mode.config.messageMode` in the [web Profile](../../../profiles/web.yml). A conversation can override the default while a Run is active. The browser `conversation/initialize` event lets plugins copy workspace draft settings to a newly created Session. Composer awaits those listeners before sending the first input. The `composer/before-send` hook receives the proposed input and can return a rejection reason. Composer publishes attachment and submission failures on the originating draft through its existing subscription.

Confirmed single and bulk deletion leave any selected conversation in the affected ownership tree before the delete request. Leaving ends its visit, and the affected conversations cannot be opened while the deletion is pending.

## Public browser contracts

| Import                                                                               | Service and purpose                                                                                                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`mini-harness/conversation/run-projection`](src/browser/run-projection-api.ts)      | `miniRunProjection` provides the current Run, history, streamed text, records and queue. Subscribe to the fields a renderer uses.                                  |
| [`mini-harness/conversation/composer`](src/browser/composer-api.ts)                  | `miniComposer` edits drafts, prepares attachments, submits input and registers commands, completions and message revisions.                                        |
| [`mini-harness/conversation/history`](src/browser/history-api.ts)                    | `miniMessages` registers message actions and record renderers.                                                                                                     |
| [`mini-harness/conversation/session-data`](src/browser/session-data/api.ts)          | `miniSessions` reads and changes the session catalog and retrieves attachments.                                                                                    |
| [`mini-harness/conversation/selection`](src/browser/selection.ts)                    | `miniSelection` selects sessions and workspaces and owns the current visit signal.                                                                                 |
| [`mini-harness/conversation/execution-client`](src/browser/execution-client.ts)      | Execution requests target explicit session IDs.                                                                                                                    |
| [`mini-harness/conversation/permissions`](src/browser/permissions.ts)                | `miniPermissions` reads and changes the current conversation or workspace draft permission; an unavailable session permission is `undefined` and cannot be edited. |
| [`mini-harness/conversation/sending-mode`](src/browser/conversation/sending-mode.ts) | `miniSendingMode` owns the current delivery mode and its configuration.                                                                                            |
| [`mini-harness/conversation/feedback`](src/browser/feedback.ts)                      | The conversation frame displays `conversation/feedback` messages until the next visit.                                                                             |

## Renderer replacement

The independently mounted `composer-view` entry occupies key `composer` in `conversation.composer-view`. History occupies key `history` in `conversation.history`. A higher-priority contribution with the same key replaces that renderer through [UI Slots](../../ui/ui-slots/README.md). The browser service entries stay active when their default views are removed or replaced. Selection changes notify the Run Projection and Composer directly. Use the renderer's signal for view-specific subscriptions and requests.

Plugins contribute above the composer through `conversation.composer-header`. The composer groups auxiliary controls from `conversation.composer` in an overflow menu when space is limited. `conversation.composer-primary` reserves an inline space for a primary control. Plugins own their controls and size them to fit the space provided. See the [composer replacement example](../../../docs/examples/browser-panel/web/composer.ts).

The history view renders assistant Markdown as text arrives and coalesces text updates per animation frame. The projection's `partialId` stays constant while `partial` grows by appending and changes when it is reset or replaced. Committed messages render immediately from history with the standard [Markdown renderer](../../ui/ui-primitives/README.md#markdown-and-lifecycle).

Assistant replies can link to workspace files with standard Markdown, for example `[README.md](README.md)` or `[My File.md](<docs/My File.md>)`. The paths are relative to the conversation’s workspace. Percent-encode URL special characters in filenames, such as `%23` for `#` and `%25` for `%`. [File Preview](../../files/file-preview/README.md) opens the destination in the workspace panel and reuses an existing tab for the same path. In user messages, `@"README.md"` remains the file reference syntax.

## Message and record extensions

Message actions target either one original user message or an entire assistant turn. The context supplies the original `rawText`, session ID, current branch leaf and an action lifetime signal. Use the target discriminant instead of reconstructing content from rendered DOM. Action IDs are unique and `order` controls their display. Actions with a `successLabel` show a check and that label for 1.5 seconds after successful completion.

Tool and record renderers use keyed priority selection. A higher priority wins; equal priorities for the same key conflict. Each mounted renderer receives a view signal. Returning `undefined` or throwing releases the attempted renderer's lifetime and lets the native fallback render. Plugin display records come from the selected SessionLog branch; a missing or failed record renderer falls back to the saved title. Private record changes still advance the projected branch leaf, preventing revision actions from using a stale leaf.

The default history view collapses an assistant turn’s execution through its last group of consecutive records. Assistant text after that group stays visible, including live text as it streams. Inside the execution disclosure, assistant text separates the existing process groups. Records without a run and Run termination notices remain standalone. Expanding or collapsing a group preserves the mounted views and their disclosure state.

Tool renderers select a placement (`input`, `output`, `summary`, `status` or `action`). Input and output use their default rendering when the renderer is missing, returns `undefined`, or fails. Return `null` to omit that section. Tools explicitly select exposed metadata with `detailKeys`; renderers read those values from `ToolView.details`. The generic history renderer does not interpret tool-specific details. Live output is available through `ToolView.streams`.

The [Tool Presentation plugin](../conversation-execution/README.md#record-publication) produces foreground tool records. Use `mini-harness/conversation/tool-record` to customize a named tool's card.

## Verification

[Conversation tests](../../../test/browser/conversation.spec.ts), [message-action tests](../../../test/browser/message-actions.spec.ts), [navigation tests](../../../test/browser/navigation.spec.ts) and [rendering tests](../../../test/browser/rendering.spec.ts) cover drafts, attachments, selection, actions and renderer remounting. [Record tests](../../../test/plugins/records.test.ts) cover extension records and branch projections; [running tests](../../../test/browser/running.spec.ts) exercise active-run interaction.

See [frontend composition](../../../docs/subsystems/frontend.md), [session coordination](../../../docs/subsystems/sessions.md), and the [UI component cookbook](../../../docs/cookbook/adding-a-ui-component.md).

Models writes typed options into the current draft. The permission and sending mode services own their state and submission hooks, independently of their replaceable UI contributions. Revision receipts report committed input identity directly, without a history scan.
