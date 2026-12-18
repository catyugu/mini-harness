# Model discovery and selection

English | [中文](README.zh.md)

Making a model available and choosing it for a request are separate operations. A new provider can join the catalog without changing the selection policy.

| Package                                                | Responsibility                                                                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [llm](llm/README.md)                                   | Defines native messages, provider adapters, catalog contracts and streaming events.                                                                                           |
| [provider-pi](provider-pi/README.md)                   | Contributes Pi connections and manages their authentication.                                                                                                                  |
| [models](models/README.md)                             | Presents a provider-independent directory and model picker.                                                                                                                   |
| [model-selection](model-selection/README.md)           | Resolves explicit requests, branch history and recent preferences in scope.                                                                                                   |
| [model-preference](model-preference/README.md)         | Remembers the last explicit choice when input is delivered.                                                                                                                   |
| [context-http](context-http/README.md)                 | Exposes context inspection, configuration and compaction; subscribes to committed session changes without owning model context.                                               |
| [context-compaction](context-compaction/README.md)     | Projects, meters and compacts a session branch for model input; it neither owns the model nor exposes HTTP routes.                                                            |
| [pi-administration](pi-administration/README.md)       | Defines the replaceable Pi administration port and the model, protocol and provider settings schemas it exchanges. Importing a contract never starts Pi or reads credentials. |
| [pi-administration-ui](pi-administration-ui/README.md) | Connects the active Pi administration service to its HTTP routes and browser manager. Disabling it leaves the model provider running.                                         |
| [context-status](context-status/README.md)             | Shows branch usage and opens the session’s compaction controls. Mounting this view does not activate plugin configuration or change a session.                                |

- [model-audit](model-audit/README.md): Records diagnostics and optional request replay data.
- [model-context](model-context/README.md): Project a branch into model messages without copying its transcript.
- [model-request-history](model-request-history/README.md): Record model attempts and query their original request settings.
