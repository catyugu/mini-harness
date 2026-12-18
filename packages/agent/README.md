# Agent loop and prompts

English | [中文](README.zh.md)

A turn needs both a request and a way to act on its result. Change the instructions without replacing the loop.

| Package                                      | Responsibility                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [prompt](prompt/README.md)                   | Selects and orders named sections in the caller’s scope.                                                      |
| [prompt-defaults](prompt-defaults/README.md) | Contributes the default guidance and user and workspace instructions.                                         |
| [agent](agent/README.md)                     | Streams a model response, schedules tool calls and reports turn events. The caller supplies the next request. |

- [agent-reasoning](agent-reasoning/README.md): Presents live and committed reasoning in the timeline.
- [agent-runner](agent-runner/README.md): Default model/tool execution loop; replacing it does not replace the Inbox.

- [run-execution](run-execution/README.md): Replaceable Run execution port, including the input it accepts.
- [run-hooks](run-hooks/README.md): Scoped input, tool-result and model-message transforms.
