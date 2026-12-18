# Model selection

English | [中文](README.zh.md)

`@catyugu/mini-harness/model-selection` exports the replaceable `harnessModelSelection` policy. The default policy tries explicit input, then the selected branch and finally the recent application preference. An unknown explicit model fails rather than silently switching.

The caller passes read-only `{ models, recent }` from the current scope plus requested options and branch selection. Policies return a binding and thinking level or a reason for unavailability. They do not receive a Cordis Context. The same policy handles admission, message delivery and session events. A replacement captures additional dependencies at its own setup boundary.

The default candidate and thinking rules are available at `@catyugu/mini-harness/model-selection/shared` without loading the Host plugin. Omit `thinkingLevel` to inherit a still-supported branch level. Use `null` to restore the provider default. Any explicit level, including `off`, must appear in `thinkingLevels`.
