# Agent loop and prompts

English | [中文](README.zh.md)

A turn needs both a request and a way to act on its result. Change the instructions without replacing the loop.

| Package                                      | Responsibility                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [prompt](prompt/README.md)                   | Selects and orders named sections in the caller’s scope.                                                                 |
| [prompt-defaults](prompt-defaults/README.md) | Contributes the default guidance and user and workspace instructions.                                                    |
| [agent](agent/README.md)                     | Streams a model response, schedules tool calls and reports turn events. The caller supplies the next request.            |
| [skills-http](skills-http/README.md)         | Serves the skills visible in a workspace using the active skills provider.                                               |
| [skill-discovery](skill-discovery/README.md) | Discovers and validates skills in Home and workspace roots and makes selected skill instructions available to the agent. |
