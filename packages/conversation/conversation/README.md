# Conversation

Composes the conversation screen, navigation, editing drafts and user-visible history. It owns browser selection and interaction state, and projects Sessions and Conversation Execution into views. Sessions owns persistent conversations, branches and attachments; Conversation Execution owns execution admission and replay.

## State and composition

- `conversation-services`: session catalog and replay routes, session data, selection, Run projection, message extensions and composer state, with independent workspace tab synchronization.
- `conversation`: default frame, history, composer, attachments and navigation.

[Sending Mode](../sending-mode/README.md) supplies delivery strategy and controls.

The `conversation-execution-web` adapter serves execution commands. The `tool-policy-web` adapter serves permissions and publishes its browser service and default picker. The shared services remain available without the conversation view.

[Sessions](../../session/sessions/README.md) provides the Session operations. [Conversation Execution](../conversation-execution/README.md) provides execution commands and replay. List summaries hint when a new Run needs to be observed. The current Run projection reads a history snapshot, follows its ordered replay, and reconciles history at settlement. Stop targets the Run ID shown in that projection. Selection changes abort the browser's obsolete requests and observation. Active server Runs continue independently. Input submission and branch selection share a per-session mutation guard in Run Projection. HTTP submissions must identify the displayed leaf or a live Run, and the server rejects stale targets. Run Projection owns history request and stream connection failures. It clears each on recovery or selection reset. Session summaries carry Session Log diagnostics and user waits.

**Default sending mode** edits `sending-mode.config.messageMode` in the [web Profile](../../../profiles/web.yml). A conversation can override the default while a Run is active. Plugins contribute workspace draft options through `conversation/draft-options`. Composer sends them with the creation request, and Sessions publishes the conversation after the owning plugins validate and persist its initial state. The `composer/before-send` hook receives the proposed input and can return a rejection reason. Composer publishes attachment and submission failures on the originating draft through its existing subscription. Draft attachment keys identify an attachment for its lifetime. Draft snapshots reuse immutable options, attachments, and revision metadata until those values change; view subscriptions can select these fields independently.

Confirmed single and bulk deletion leave any selected conversation in the affected ownership tree before the delete request. Leaving ends its visit, and the affected conversations cannot be opened while the deletion is pending.

## Public browser contracts

| Import                                                                           | Service and purpose                                                                                                                                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`mini-harness/conversation/run-projection`](src/browser/run-projection-api.ts)  | `miniRunProjection` provides the current Run, history, streamed text, records and queue. History load state and run activity are independent. The streamed reply has its own snapshot and subscription. |
| [`mini-harness/conversation/composer`](src/browser/composer-api.ts)              | `miniComposer` edits drafts, prepares attachments, submits input and registers commands, completions and message revisions.                                                                             |
| [`mini-harness/conversation/history`](src/browser/history-api.tsx)               | `miniMessages` registers message footer items and record renderers for the calling Fiber.                                                                                                               |
| [`mini-harness/conversation/session-data`](src/browser/session-data/api.ts)      | `miniSessions` reads and changes the session catalog and retrieves attachments.                                                                                                                         |
| [`mini-harness/conversation/selection`](src/browser/selection.ts)                | `miniSelection` selects sessions and workspaces and owns the current visit signal.                                                                                                                      |
| [`mini-harness/conversation/execution-client`](src/browser/execution-client.ts)  | Execution requests target explicit session IDs.                                                                                                                                                         |
| [`mini-harness/conversation/permissions`](../tool-policy/src/browser/setup.ts)   | `miniPermissions` reads and changes the current conversation or workspace draft permission; an unavailable session permission is `undefined` and cannot be edited.                                      |
| [`mini-harness/conversation/sending-mode`](../sending-mode/src/browser/setup.ts) | `miniSendingMode` owns the current delivery mode and its configuration.                                                                                                                                 |
| [`mini-harness/conversation/feedback`](src/browser/feedback.ts)                  | The conversation frame displays `conversation/feedback` messages until the next visit.                                                                                                                  |

## Renderer replacement

The default conversation view occupies key `composer` in `conversation.composer-view`. History occupies key `history` in `conversation.history`. A higher-priority contribution with the same key replaces that renderer through [UI Slots](../../ui/ui-slots/README.md). The browser service entries stay active when their default views are removed or replaced. Selection changes notify the Run Projection and Composer directly. Composer owns slash-command resolution and execution, including when a replacement view calls `send()`. Slash commands use the same completion contract as other triggers. Use the renderer's signal for view-specific subscriptions and requests.

Plugins contribute above the composer through `conversation.composer-header`. The outlet lets collapsible panes use the available height and scrolls when necessary. A temporary exclusive view can replace the renderer at the `composer` key and leave the Composer Model active. The composer groups auxiliary controls from `conversation.composer` in an overflow menu when space is limited. `conversation.composer-primary` reserves an inline space for a primary control. Plugins own their controls and size them to fit the space provided. See the [composer replacement example](../../../docs/examples/browser-panel/web/composer.tsx).

The history view renders assistant Markdown as text arrives and coalesces text updates per animation frame. The projection's `getPartial().partialId` stays constant while `partial` grows by appending and changes when it is reset or replaced. Committed messages render immediately from history with the standard [Markdown renderer](../../ui/ui-markdown/README.md).

Assistant replies can link to workspace files with standard Markdown, for example `[README.md](README.md)` or `[My File.md](<docs/My File.md>)`. The paths are relative to the conversation’s workspace. Percent-encode URL special characters in filenames, such as `%23` for `#` and `%25` for `%`. [File Preview](../../files/file-preview/README.md) opens the destination in the workspace panel and reuses an existing tab for the same path. In user messages, `@"README.md"` remains the file reference syntax.

## Message and record extensions

Message footer items share the row after the timestamp and target either one original user message or an entire assistant turn. Register an item with `registerFooterItem`, a unique ID, optional `order` and a React component. The component may return null. Assistant targets contain a nonempty list of original assistant messages; the first and last messages identify the turn and its end. The context supplies the original `rawText`, session ID, current branch leaf and an item lifetime signal. Use the target discriminant instead of reconstructing content from rendered DOM. `actionControl` creates a standard icon button contribution with a visibility predicate; its optional `successLabel` shows a check and that label for 1.5 seconds after successful completion.

Tool and record renderers use keyed priority selection. A higher priority wins; equal priorities for the same key conflict. Each renderer receives a signal valid for the contribution and the current history view and visit. Use React effect cleanup for resources tied to an individual mounted component. A tool-card part returning `undefined` or throwing displays its native fallback. Plugin display records come from the selected SessionLog branch; a missing or failed record renderer falls back to the saved title. Private record changes still advance the projected branch leaf, preventing revision actions from using a stale leaf.

The default history view collapses an assistant turn’s execution through its last group of consecutive records. Assistant text after that group stays visible, including live text as it streams. Inside the execution disclosure, assistant text separates the existing process groups. Records without a run and Run termination notices remain standalone. Expanding or collapsing a group preserves the mounted views and their disclosure state.

Tool renderers select a placement (`input`, `output`, `summary`, `status` or `action`). Input and output use their default rendering when the renderer is missing, returns `undefined`, or fails. Return `null` to omit that section. Tools explicitly select exposed metadata with `detailKeys`; renderers read those values from `ToolView.details`. The generic history renderer does not interpret tool-specific details. Live output is available through `ToolView.streams`.

The [Tool Presentation plugin](../conversation-execution/README.md#record-publication) produces foreground tool records. Use `mini-harness/conversation/tool-record` to customize a named tool's card.

## Verification

[Conversation tests](../../../test/browser/conversation.spec.ts), [message-action tests](../../../test/browser/message-actions.spec.ts), [navigation tests](../../../test/browser/navigation.spec.ts) and [rendering tests](../../../test/browser/rendering.spec.ts) cover drafts, attachments, selection, actions and renderer remounting. [Record tests](../../../test/plugins/records.test.ts) cover extension records and branch projections; [running tests](../../../test/browser/running.spec.ts) exercise active-run interaction.

See [frontend composition](../../../docs/subsystems/frontend.md), [session coordination](../../../docs/subsystems/sessions.md), and the [UI component cookbook](../../../docs/cookbook/adding-a-ui-component.md).

Models writes typed options into the current draft. The tool access, approval and sending mode services own their state and submission hooks, independently of their replaceable UI contributions. Revision receipts report committed input identity directly, without a history scan.
