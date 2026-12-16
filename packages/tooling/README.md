# Building plugins and distributions

English | [中文](README.zh.md)

Choose the smallest build workflow your package needs. A browser plugin can build independently; a distribution must also map its workspace exports to the final package.

| Package                  | Responsibility                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------- |
| [build](build/README.md) | Provides TypeScript defaults, Vite library settings and workspace assembly helpers. |
