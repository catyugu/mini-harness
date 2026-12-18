# Context management

English | [中文](README.zh.md)

The optional context-compaction provider prepares model input, prunes tool output, replaces older images with references and handles input-limit recovery. The model executor owns retries. The `context-management-web` adapter exposes settings, statistics, projection revisions and manual compaction.

Use `@catyugu/mini-harness/context-management/shared` for the settings schema, range checks and state types without loading HTTP endpoints.

## Measure the projected request

Use the adapter counter when available. Otherwise estimate from native content and calibrate against the latest same-model attempt with known input usage and an uncalibrated estimate. Count cache reads and writes once. Set both the context and output limits. The selected branch’s statistics include summary calls and retries. Summaries contribute time and usage but not model steps. Model Audit is not required.

Tool excerpts keep a head, tail and original reference. `read_context` retrieves original messages and results. Images are offloaded independently. These transformations do not erase history.

## Commit only a smaller request

Automatic, manual and overflow compaction summarize a contiguous prefix ending at a complete tool exchange. Pending input and attachments stay intact. Retention ratio and target occupancy are preferences: release whole consumed exchanges until the projected suffix and checkpoint fit. Reject a replacement that does not shrink the request or still exceeds the budget.

Rolling summaries reserve room for instructions, the preceding checkpoint, new text and the next output. Measure each segment and the final request with all projections applied. Bound summary output by both the summary model and the remaining destination space.

## Manual operation

`/compact` runs a cancellable task in the conversation lane using the branch’s last ordinary model, prompt, tool schemas and output limit. Unload or deletion cancels it. Expand the checkpoint to inspect the actual summary. Disabling automatic compaction does not disable pruning or manual compaction.

The plugin page sets Profile defaults. Restoring there saves the original defaults. The composer edits a full conversation override; restoring there removes it and resumes inheritance. Before the first message the workspace draft holds the choice, then writes it to the new session before the first Run.

The Settings form and Composer popover use the same controls and validators from `@catyugu/mini-harness/context-management/client`; importing them does not activate either surface.

`context-management-web` loads the Host route adapter at `@catyugu/mini-harness/context-management`. Import its contract from `@catyugu/mini-harness/context-management/shared` without mounting routes.
