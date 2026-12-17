# Model discovery and selection

English | [中文](README.zh.md)

Making a model available and choosing it for a request are separate operations. A new provider can join the catalog without changing the selection policy.

| Package                                            | Responsibility                                                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [llm](llm/README.md)                               | Defines native messages, provider adapters, catalog contracts and streaming events.                                             |
| [provider-pi](provider-pi/README.md)               | Contributes Pi connections and manages their authentication.                                                                    |
| [models](models/README.md)                         | Presents a provider-independent directory and model picker.                                                                     |
| [model-selection](model-selection/README.md)       | Resolves explicit requests, branch history and recent preferences in scope.                                                     |
| [model-preference](model-preference/README.md)     | Remembers the last explicit choice when input is delivered.                                                                     |
| [context-http](context-http/README.md)             | Exposes context inspection, configuration and compaction; subscribes to committed session changes without owning model context. |
| [context-compaction](context-compaction/README.md) | Projects, meters and compacts a session branch for model input; it neither owns the model nor exposes HTTP routes.              |
