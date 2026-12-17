# From input to a Run

English | [中文](README.zh.md)

Conversation decides when accepted input reaches a Run. Its neighboring plugins set delivery preferences, constrain tool access and present the results. Durable history belongs to [Sessions](../session/README.md).

| Package                                              | Responsibility                                                                                                              |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [input](input/README.md)                             | Combines text and plugin contributions.                                                                                     |
| [sending-mode](sending-mode/README.md)               | Sets the default delivery mode for new submissions.                                                                         |
| [conversation](conversation/README.md)               | Coordinates the Inbox, Runs, history projections and composer.                                                              |
| [tool-policy](tool-policy/README.md)                 | Applies conversation tool access and inherited read-only restrictions.                                                      |
| [agent-reasoning](agent-reasoning/README.md)         | Presents live and committed reasoning in the timeline.                                                                      |
| [conversation-title](conversation-title/README.md)   | Provides a deterministic title and optional model-generated titles.                                                         |
| [model-audit](model-audit/README.md)                 | Records diagnostics and optional request replay data.                                                                       |
| `session-event`                                      | Identity and decoding of a posted conversation event.                                                                       |
| `session-event-delivery`                             | Branch-aware event delivery and acknowledgements.                                                                           |
| `session-transcript`                                 | Read and append transcript message records.                                                                                 |
| `tool-journal`                                       | Own invocation facts, delivery receipts and their original record identity.                                                 |
| `model-context`                                      | Project a branch into model messages without copying its transcript.                                                        |
| `model-request-history`                              | Record model attempts and query their original request settings.                                                            |
| `text-delta`                                         | Encode reversible changes between two strings.                                                                              |
| `record-source`                                      | Resolve the producing Fiber to a stable record owner.                                                                       |
| `conversation-stream`                                | Wire schema and incremental state of the conversation stream.                                                               |
| `transcript-view`                                    | Client-neutral message and history presentation.                                                                            |
| `run-execution`                                      | Replaceable Run execution port, including the input it accepts.                                                             |
| `conversation-inbox`                                 | Own queued inputs, steering, recovery and duplicate delivery checks.                                                        |
| `conversation-http`                                  | Conversation HTTP transport and session search; does not own the Inbox.                                                     |
| `conversation-submission`                            | Submission identities, revisions and accepted input shape; a type-only contract.                                            |
| `agent-runner`                                       | Default model/tool execution loop; replacing it does not replace the Inbox.                                                 |
| `run-hooks`                                          | Scoped input, tool-result and model-message transforms.                                                                     |
| `tool-display`                                       | Select and invoke a scoped tool presentation provider.                                                                      |
| `live-record`                                        | Validate and bind a live display to the producer identity.                                                                  |
| `client-sessions`                                    | Retains individual session mirrors, including a session not selected in the UI.                                             |
| `session-selection`                                  | Owns the active workspace, conversation and selection lifetime.                                                             |
| `conversation-composer`                              | Owns editing, drafts, completions, and input submission.                                                                    |
| `conversation-view`                                  | Independent browser conversation page, timeline and UI extension slots.                                                     |
| [background-http](background-http/README.md)         | Exposes background work, output cursors and cancellation over HTTP. The background service owns jobs.                       |
| [tool-policy-http](tool-policy-http/README.md)       | Maps conversation permission reads and edits onto the active tool-policy owner.                                             |
| [background-jobs](background-jobs/README.md)         | Runs background tools, retains output cursors and drains jobs when their owner ends. It is independent of the HTTP adapter. |
| [session-tool-policy](session-tool-policy/README.md) | Implements tool permissions from committed session records, including inherited read-only restrictions.                     |

The [default title provider](default-conversation-title/README.md) and [AI title provider](conversation-title/README.md) read the same original user input through the [title source](conversation-title-source/README.md).
