# Execution

English | [中文](execution.zh.md)

[Conversation](../../packages/conversation/conversation/README.md) accepts input into a durable Inbox and requests an exclusive Run through [Tasks](../../packages/tasks/README.md). The Task ID is the Run ID. Closing the browser only stops observation.

## A model turn

The strategy resolves scoped providers at delivery. [Model Selection](../../packages/model/model-selection/README.md) applies explicit, inherited and recent choices. [Agent](../../packages/agent/agent/README.md) consumes the prepared context, streams events and calls [Tools](../../packages/tools/tools/README.md). The strategy commits results through Sessions. The caller, not Agent, owns context and display.

Queue waits for the next Run. Steer enters at a complete model and tool boundary. Interrupt first accepts new input, then cancels and waits for the active Run. Stop pauses the Inbox before cancelling the matching Run. On restart, unfinished Runs become interrupted, not replayed; unpaused pending work can start again.

## Independent lifetimes

[Background](../../packages/background/background/README.md) submits eligible tools under the provider Fiber. [Subagents](../../packages/subagents/README.md) creates owned sessions with their own Inbox. A fork excludes the active assistant tool batch. [Terminals](../../packages/terminal/terminal/README.md) can outlive a Run. Deleting the conversation drains resources for the selected tree.
