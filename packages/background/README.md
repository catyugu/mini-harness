# Background

The optional `background` Profile plugin manages independent tool work. `start_background` returns a work ID after saving admission. `background_control` lists, inspects, reads output from, waits for or cancels work in the calling conversation.

Eligible tools declare the `background` tag. Background calls Tools with the validated arguments, binds execution to the tool provider's Fiber and uses Tasks for cancellation and waiting. A Run can finish or stop while work continues. Session deletion and plugin disposal cancel and drain affected work.

Background retains bounded channel output with UTF-8 byte cursors. Terminal results retain the tool summary or a bounded text projection and retain the compact `displayDetails` supplied by the tool. Output is committed before the terminal summary, so listing work and retrying reports read summary records alone. Output requests load just the selected work's stream. The optional `report` function posts a timeline event rather than a queued message. A terminal event follows the durable outcome and uses the work ID as part of its deduplication key. A finished wait result acknowledges the event to prevent duplicate model delivery. Startup marks unfinished work interrupted and recovers missed events.

The `background` service emits `background/changed` on admission, progress, output and settlement. The `background-web` adapter consumes the background service. It exposes work operations and translates those changes into projection revisions. The independent `ui-background` Client mounts a conversation header panel and renders tool receipts. Tool providers can contribute input, summary and diagnostic renderers by tool name through the Conversation history API. The panel supports incremental output reads and cancellation.
