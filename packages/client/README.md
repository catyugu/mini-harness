# Browser UI

English | [中文](README.zh.md)

A browser plugin chooses where to mount its view and which data to observe. Shared controls receive labels and actions from the view; they do not fetch business data.

| Package                                       | Responsibility                                                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [ui-runtime](ui-runtime/README.md)            | Shares observable data, configuration mirrors and resource reads.                                               |
| [ui-slots](ui-slots/README.md)                | Matches contributions to mounted slots and withdraws them with their owners.                                    |
| [ui-layout](ui-layout/README.md)              | Owns the responsive frame, main pages, tabs and dialogs.                                                        |
| [ui-primitives](ui-primitives/README.md)      | Supplies reusable React controls.                                                                               |
| [client-locale](locale/README.md)             | Selects the language and resolves feature dictionaries.                                                         |
| [session-helper](session-helper/README.md)    | Adds copy, edit and fork actions to message footers.                                                            |
| [client-file-preview](file-preview/README.md) | Displays workspace files, attachments and in-memory resources.                                                  |
| [workspace-links](workspace-links/README.md)  | Resolves workspace links rendered inside Markdown and binds navigation to the lifetime of the rendered content. |
