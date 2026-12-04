# Conversation

Composes the conversation screen, navigation, editing drafts and user-visible history. It owns browser selection and interaction state, and projects Sessions and Runs into views. Sessions owns persistent conversations, branches and attachments; Runs owns execution admission and replay.

## State and composition

| Entry                       | Responsibility                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core:sessions-data`        | Session metadata and list summaries in `miniSessions`. The server joins list summaries. Selection owns the selected workspace and Session IDs.       |
| `core:conversation`         | Page composition, navigation requests, interaction feedback, and the current Run projection. Server routes transform history and replay for display. |
| `core:composer`             | Drafts, editing, sending modes, message submission and the native composer renderer.                                                                 |
| `core:history`              | Message and record display, rendering extensions and the native history renderer.                                                                    |
| `core:navigation`           | Conversation tree, search, rename, bulk selection, export and deletion controls.                                                                     |
| `core:workspace-navigation` | Workspace picker and synchronization with workspace panels.                                                                                          |

[Sessions](../sessions/README.md) provides the Session operations. [Runs](../runs/README.md) provides execution commands and replay. List summaries hint when a new Run needs to be observed. The current Run projection reads a history snapshot, follows its ordered replay, and reconciles history at settlement. Selection changes abort the browser's obsolete requests and observation. Active server Runs continue independently. Run Projection owns history request and stream connection failures. It clears each on recovery or selection reset. Session summaries carry Session Log diagnostics and user waits.

**Default sending mode** edits `sending-mode.config.messageMode` in the [web Profile](../../profiles/web.yml). A conversation can override the default while a Run is active. The browser `conversation/initialize` event lets plugins copy workspace draft settings to a newly created Session. Composer awaits those listeners before sending the first input. The `composer/before-send` hook receives the proposed input and can return a rejection reason. Composer publishes attachment and submission failures on the originating draft through its existing subscription.

## Public browser contracts

| Import                                                                          | Service and purpose                                                                                                                                                      |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`mini-harness/conversation/run-projection`](src/browser/run-projection-api.ts) | `miniRunProjection` provides the current Run, history, streamed text and records, active tools and queue. Subscribe to the fields a renderer uses.                       |
| [`mini-harness/conversation/composer`](src/browser/composer-api.ts)             | `miniComposer` edits drafts, prepares attachments, submits input and registers commands, completions and revision modes.                                                 |
| [`mini-harness/conversation/history`](src/browser/history-api.ts)               | `miniMessages` registers message actions, tool views and plugin-record renderers.                                                                                        |
| [`mini-harness/conversation/navigation`](src/browser/navigation-api.ts)         | `harnessBrowser` reads current Session and workspace metadata, requests navigation, observes changes and reports operation feedback until navigation or the next report. |

## Renderer replacement

The native composer occupies key `composer` in `conversation.composer-view`. History occupies key `history` in `conversation.history`. A higher-priority contribution with the same key replaces that renderer through [UI Slots](../ui-slots/README.md). The owning Entries preserve the draft and Run projection through a renderer remount. Use the renderer's signal for view-specific subscriptions and requests.

Plugins contribute above the composer through `conversation.composer-header`. The composer groups auxiliary controls from `conversation.composer` in an overflow menu when space is limited. `conversation.composer-primary` reserves an inline space for a primary control. Plugins own their controls and size them to fit the space provided. See the [composer replacement example](../../docs/examples/browser-panel/web/composer.ts).

## Message and record extensions

Message actions target either one original user message or an entire assistant turn. The context supplies the original `rawText`, session ID, current branch leaf and an action lifetime signal. Use the target discriminant instead of reconstructing content from rendered DOM. Action IDs are unique and `order` controls their display.

Tool and record renderers use keyed priority selection. A higher priority wins; equal priorities for the same key conflict. Each mounted renderer receives a view signal. Returning `undefined` or throwing releases the attempted renderer's lifetime and lets the native fallback render. Plugin display records come from the selected SessionLog branch; a missing or failed record renderer falls back to the saved title. Private record changes still advance the projected branch leaf, preventing revision actions from using a stale leaf.

Tool renderers select a placement (`body`, `summary`, `status` or `action`). Tools explicitly select exposed metadata with `detailKeys`; renderers read those values from `ToolView.details`. The generic history renderer does not interpret tool-specific details. Live output is available through `ToolView.streams`.

Server plugins can import [`mini-harness/conversation/display-events`](src/server/display-events.ts) and listen for `conversation/tool-projection`. The synchronous hook transforms a clone of a tool result's text/image content-block array for browser history or replay. Handlers resolve in the conversation's scope; a failed or invalid transformation is logged and preserves the previous projected content. This presentation hook does not modify the durable tool result or the model's context.

## Verification

[Conversation tests](../../test/browser/conversation.spec.ts), [message-action tests](../../test/browser/message-actions.spec.ts), [navigation tests](../../test/browser/navigation.spec.ts) and [rendering tests](../../test/browser/rendering.spec.ts) cover drafts, attachments, selection, actions and renderer remounting. [Record tests](../../test/plugins/records.test.ts) cover extension records and branch projections; [running tests](../../test/browser/running.spec.ts) exercise active-run interaction.

See [frontend composition](../../docs/subsystems/frontend.md), [session coordination](../../docs/subsystems/sessions.md), and the [UI component cookbook](../../docs/cookbook/adding-a-ui-component.md).

Conversation State owns selection activation, run projection and message contributions. The default Conversation, Composer View and History entries mount views against those services. Disabling a view keeps the service and its draft or projection available to a replacement. Models contributes model and thinking choices at submission time, the permissions plugin owns its selector and draft mode, and Sending Mode applies the delivery strategy while a run is active.
