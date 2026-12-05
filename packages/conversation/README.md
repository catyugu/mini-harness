# Conversation

Composes the conversation screen, navigation, editing drafts and user-visible history. It owns browser selection and interaction state, and projects Sessions and Conversation Execution into views. Sessions owns persistent conversations, branches and attachments; Conversation Execution owns execution admission and replay.

## State and composition

| Entry                  | Responsibility                                                          |
| ---------------------- | ----------------------------------------------------------------------- |
| `sessions-data`        | Session metadata, navigation selection and remote updates.              |
| `conversation-state`   | Run projection and navigation activation.                               |
| `conversation`         | Default conversation frame and feedback.                                |
| `composer`             | Drafts and submission.                                                  |
| `composer-view`        | Default editor.                                                         |
| `sending-mode`         | Default and per-conversation input delivery strategy.                   |
| `history`              | Default message view, actions, tool views and record contributions.     |
| `navigation`           | Conversation tree, search, rename, bulk selection, export and deletion. |
| `workspace-navigation` | Workspace picker and synchronization with workspace panels.             |

[Sessions](../sessions/README.md) provides the Session operations. [Conversation Execution](../conversation-execution/README.md) provides execution commands and replay. List summaries hint when a new Run needs to be observed. The current Run projection reads a history snapshot, follows its ordered replay, and reconciles history at settlement. Stop targets the Run ID shown in that projection. Selection changes abort the browser's obsolete requests and observation. Active server Runs continue independently. Run Projection owns history request and stream connection failures. It clears each on recovery or selection reset. Session summaries carry Session Log diagnostics and user waits.

**Default sending mode** edits `sending-mode.config.messageMode` in the [web Profile](../../profiles/web.yml). A conversation can override the default while a Run is active. The browser `conversation/initialize` event lets plugins copy workspace draft settings to a newly created Session. Composer awaits those listeners before sending the first input. The `composer/before-send` hook receives the proposed input and can return a rejection reason. Composer publishes attachment and submission failures on the originating draft through its existing subscription.

## Public browser contracts

| Import                                                                          | Service and purpose                                                                                                                                                      |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`mini-harness/conversation/run-projection`](src/browser/run-projection-api.ts) | `miniRunProjection` provides the current Run, history, streamed text, records and queue. Subscribe to the fields a renderer uses.                                        |
| [`mini-harness/conversation/composer`](src/browser/composer-api.ts)             | `miniComposer` edits drafts, prepares attachments, submits input and registers commands, completions and message revisions.                                              |
| [`mini-harness/conversation/history`](src/browser/history-api.ts)               | `miniMessages` registers message actions and record renderers.                                                                                                           |
| [`mini-harness/conversation/navigation`](src/browser/navigation-api.ts)         | `harnessBrowser` reads current Session and workspace metadata, requests navigation, observes changes and reports operation feedback until navigation or the next report. |

## Renderer replacement

The independently mounted `composer-view` entry occupies key `composer` in `conversation.composer-view`. History occupies key `history` in `conversation.history`. A higher-priority contribution with the same key replaces that renderer through [UI Slots](../ui-slots/README.md). The owning Entries preserve the draft and Run projection through a renderer remount. Use the renderer's signal for view-specific subscriptions and requests.

Plugins contribute above the composer through `conversation.composer-header`. The composer groups auxiliary controls from `conversation.composer` in an overflow menu when space is limited. `conversation.composer-primary` reserves an inline space for a primary control. Plugins own their controls and size them to fit the space provided. See the [composer replacement example](../../docs/examples/browser-panel/web/composer.ts).

## Message and record extensions

Message actions target either one original user message or an entire assistant turn. The context supplies the original `rawText`, session ID, current branch leaf and an action lifetime signal. Use the target discriminant instead of reconstructing content from rendered DOM. Action IDs are unique and `order` controls their display.

Tool and record renderers use keyed priority selection. A higher priority wins; equal priorities for the same key conflict. Each mounted renderer receives a view signal. Returning `undefined` or throwing releases the attempted renderer's lifetime and lets the native fallback render. Plugin display records come from the selected SessionLog branch; a missing or failed record renderer falls back to the saved title. Private record changes still advance the projected branch leaf, preventing revision actions from using a stale leaf.

Tool renderers select a placement (`body`, `summary`, `status` or `action`). Tools explicitly select exposed metadata with `detailKeys`; renderers read those values from `ToolView.details`. The generic history renderer does not interpret tool-specific details. Live output is available through `ToolView.streams`.

Server plugins can import [`mini-harness/conversation/display-events`](src/server/display-events.ts) and listen for `conversation/tool-projection`. Tool presentations use the same record renderer registry as other plugins. Use `mini-harness/conversation/tool-record` to supply custom card content for a named tool. The synchronous hook transforms a clone of a tool result's text/image content-block array for browser history or replay. Handlers resolve in the conversation's scope; a failed or invalid transformation is logged and preserves the previous projected content. This presentation hook does not modify the durable tool result or the model's context.

## Verification

[Conversation tests](../../test/browser/conversation.spec.ts), [message-action tests](../../test/browser/message-actions.spec.ts), [navigation tests](../../test/browser/navigation.spec.ts) and [rendering tests](../../test/browser/rendering.spec.ts) cover drafts, attachments, selection, actions and renderer remounting. [Record tests](../../test/plugins/records.test.ts) cover extension records and branch projections; [running tests](../../test/browser/running.spec.ts) exercise active-run interaction.

See [frontend composition](../../docs/subsystems/frontend.md), [session coordination](../../docs/subsystems/sessions.md), and the [UI component cookbook](../../docs/cookbook/adding-a-ui-component.md).

Conversation State owns selection activation and run projection. Composer owns drafts and submission. History provides message rendering contributions and the default view. A slot replacement uses the same draft and message registries. Models owns the selection controls and writes typed options into the current draft, the permissions plugin owns its selector and draft mode, and Sending Mode contributes the delivery policy and its submit button through the slot registry. Revision receipts report committed input identity directly, without a history scan.
