# Questions

Questions lets the main Agent ask a batch of multiple-choice questions in the Web Profile. The built-in entry is enabled by default and can be turned off in Built-in plugins. The tool stays available in Read-only mode.

The public question, answer, configuration and Endpoint contracts are available from `@catyugu/mini-harness/questions`.

## Tool and timing

`ask_user_question` takes a `questions` array. Each question contains text, a `single` or `multiple` selection mode, labeled options and recommended zero-based option indices. Single selection requires one recommended option. Multiple selection requires at least one. Users can choose a custom answer or skip a question.

The tool call waits for up to `waitSeconds` (120 seconds by default). The ordinary composer and sending modes stay available. An answer or skip submitted during the wait becomes the tool result. When the deadline passes, the tool returns a pending message and the question remains answerable. Queue and Steer keep the question waiting and deliver at their usual boundaries. Interrupt and Stop cancel the current Run. The server sets the deadline when the tool starts. Browser focus, editing, collapse and disconnection leave it in place. If a submission reaches the server after the deadline, the answer is committed as an event.

## Ownership and recovery

`conversation/waiting-for-user` reflects live and persistent pending batches on the selected branch. It does not restrict the ordinary composer.

Questions owns the live waits and the Web draft. The original Assistant tool call and tool result identify a batch by Run and call ID. Questions appends a branch-scoped `questions/answer` record before completing a live wait. The service projects batches from the selected branch's question calls, answer records, late answer events and tool execution states. A committed answer remains recorded even if its tool result is never delivered to the model. It stays independent of context compaction. Late replies and skipped batches become timeline events keyed by the original tool call. The batch settles immediately on the selected branch; the model receives the event at a safe boundary, without an Inbox entry.

After the tool has returned pending, stopping a Run, disconnecting and restarting leave the question available on its branch. Forks copy visible history and settled answers. Pending questions require a Run belonging to the current conversation. Deleting the conversation removes all its questions. The server projects a recorded valid call with outcome unknown as pending when restart marks its Run interrupted. A hard crash can leave both an unstarted call and a started call without a durable result. The existing records cannot distinguish these two cases. A recorded cancellation, skip or failure closes an unanswered call.

See the [user guide](../../docs/user/getting-started.md#answer-questions-and-review-approvals) for the Web interaction.
