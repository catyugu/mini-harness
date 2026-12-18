# Background

English | [中文](README.zh.md)

The optional `background` entry accepts tools marked with the `background` tag. `start_background` returns a work ID after durable admission. `background_control` lists, inspects, reads, waits for or cancels work in the calling conversation.

[Tools](../../tools/tools/README.md) validates arguments and binds execution to the provider Fiber. [Tasks](../../tasks/README.md) owns waiting and cancellation. Ending the foreground Run does not cancel independent work. Session deletion and plugin disposal do cancel and drain affected work.

## Output and notices

Channel output is bounded and read using UTF-8 byte cursors. Commit output before the terminal summary and compact `details`. Listings need only summaries. `report` sends a timeline event, not a queued message. Terminal events use the work ID for deduplication; a finished wait acknowledges the event. Restart marks unfinished work interrupted and retries missed notices.

`background/changed` signals admission, progress, output and settlement. `background-web` exposes operations and projection revisions. `ui-background` shows the name, arguments, progress, result and cancellation controls in the header. Expand a row for full input and incremental output, including failure or cancellation summaries.

`background-web` loads the Host route adapter at `@catyugu/mini-harness/background-http`. Import its contract from `@catyugu/mini-harness/background/shared` without mounting routes.
