# From input to a Run

English | [中文](README.zh.md)

Conversation decides when accepted input reaches a Run. Its neighboring plugins set delivery preferences, constrain tool access and present the results. Durable history belongs to [Sessions](../session/README.md).

| Package                                | Responsibility                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| [input](input/README.md)               | Combines text and plugin contributions.                                          |
| [sending-mode](sending-mode/README.md) | Sets the default delivery mode for new submissions.                              |
| [conversation](conversation/README.md) | Coordinates the Inbox, Runs, history projections and composer.                   |
| `session-transcript`                   | Read and append transcript message records.                                      |
| `conversation-stream`                  | Wire schema and incremental state of the conversation stream.                    |
| `conversation-inbox`                   | Own queued inputs, steering, recovery and duplicate delivery checks.             |
| `conversation-http`                    | Conversation HTTP transport and session search; does not own the Inbox.          |
| `conversation-submission`              | Submission identities, revisions and accepted input shape; a type-only contract. |
| `conversation-composer`                | Owns editing, drafts, completions, and input submission.                         |
| `conversation-view`                    | Independent browser conversation page, timeline and UI extension slots.          |

The [default title provider](../session/session-title/README.md) and [AI title provider](../session/ai-session-title/README.md) read the same original user input through the [title source](session-transcript/README.md).

- [message-actions](message-actions/README.md): Adds copy, edit and fork actions to message footers.
