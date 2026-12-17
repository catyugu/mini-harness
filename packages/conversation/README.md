# From input to a Run

English | [中文](README.zh.md)

Conversation decides when accepted input reaches a Run. Its neighboring plugins set delivery preferences, constrain tool access and present the results. Durable history belongs to [Sessions](../session/README.md).

| Package                                            | Responsibility                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| [input](input/README.md)                           | Combines text and plugin contributions.                                |
| [sending-mode](sending-mode/README.md)             | Sets the default delivery mode for new submissions.                    |
| [conversation](conversation/README.md)             | Coordinates the Inbox, Runs, history projections and composer.         |
| [tool-policy](tool-policy/README.md)               | Applies conversation tool access and inherited read-only restrictions. |
| [agent-reasoning](agent-reasoning/README.md)       | Presents live and committed reasoning in the timeline.                 |
| [conversation-title](conversation-title/README.md) | Provides a deterministic title and optional model-generated titles.    |
| [model-audit](model-audit/README.md)               | Records diagnostics and optional request replay data.                  |
