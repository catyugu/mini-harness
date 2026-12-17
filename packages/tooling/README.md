# Building plugins and distributions

English | [中文](README.zh.md)

Choose the smallest build workflow your package needs. A browser plugin can build independently; a distribution must also map its workspace exports to the final package.

| Package                                        | Responsibility                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| [build](build/README.md)                       | Configures a Vite library for an independently built browser plugin.          |
| [package-assembly](package-assembly/README.md) | Resolves workspace exports to public addresses in one installed distribution. |
