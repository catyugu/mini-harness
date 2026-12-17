# Documentation

English | [中文](README.zh.md)

The optional Host plugin `@catyugu/mini-harness/documentation` registers a single read-only tool, `documentation`. It describes the installed release, not the live Profile. Both default Profiles include it through `profiles/base.patch.yml`. Removing the entry revokes the tool; no prompt text or background service remains.

## Look up a contract

Call with no arguments for the version and language choices. The optional `path` is a logical address, never a file path. An explicit language overrides the saved preference. Without either, choose English or Simplified Chinese. Copy the returned continuation address to read the next section.

```json
{ "path": "zh/cookbook/adding-a-tool" }
```

Follow [Add a tool](../../docs/cookbook/adding-a-tool.md) to `services/harnessTools` and `modules/tools/ToolPort`. Public imports come from the installed manifest. Browser-only modules are not Node runtime imports. Missing or stale files fail closed: the tool does not search the workspace, switch languages or install packages.

The release build derives directories and reverse links from the same index as the declarations. Each lookup checks the installed manifest and index revisions before reusing parsed data. Documents and declaration spans still undergo content checks on every read.
