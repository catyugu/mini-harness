# Questions

English | [中文](README.zh.md)

The default Web entry exposes `ask_user_question` to the main agent, including Read-only mode. Disable the entry through Profile YAML. Public data and endpoint contracts are in `@catyugu/mini-harness/questions/shared`.

## Waiting is not approval

Each element of `questions` has text, labeled options, a `single` or `multiple` mode and zero-based recommended indices. Single choice recommends exactly one; multiple choice recommends at least one. Users can give a custom answer or skip.

The server starts `waitSeconds` when execution begins, defaulting to 120 seconds. A timely answer becomes the tool result. At expiry the tool returns pending but the question stays answerable. Browser focus, editing and disconnection do not move the deadline. The ordinary composer stays available. Queue and Steer keep their delivery boundaries. Stop and Interrupt cancel the current Run.

## Branch ownership and recovery

The original Run and call ID identify the batch. Commit `questions/answer` on the selected branch before resolving a live wait. Late replies and skips settle the branch immediately and reach the model as deduplicated timeline events at a safe boundary, not as Inbox messages. Answers survive compaction. `conversation/waiting-for-user` reflects outstanding batches without restricting the composer.

After pending is returned, stopping or restarting leaves the batch available on its branch. Forks copy visible history and answers, but pending actions require a Run belonging to the current conversation. On restart an interrupted valid call with no durable outcome remains pending: a crash may hide whether execution began. Recorded cancellation, failure or skip closes the call. Deletion removes its questions.
