# Model audit

English | [中文](README.zh.md)

`@catyugu/mini-harness/model-audit` records optional request replay patches and execution diagnostics. It reconstructs audited requests from the [session log](../../../docs/session-log.md). Turning it off does not disable ordinary request measurements or context management. Replay stores per-message changes against the original context. Appending file paths to a message reuses its existing image bytes. Audit records can include local paths.
