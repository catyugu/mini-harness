# Prompt

English | [中文](README.zh.md)

`@catyugu/mini-harness/prompt` defines the type-only `harnessPrompt` contract. The [scoped provider](../scoped-prompt/README.md) resolves and renders sections. Register a named section directly on the service; do not wrap the call in another effect. The nearest scope wins. For the same ID in that scope, the highest priority wins; equal winners conflict. Selected sections render in ascending order, then by ID.

The caller supplies the render context. Rendering runs under the provider Fiber and the request’s signal. Ending the registering Fiber or an explicitly delegated owner removes the section. Withdrawing a selected section cancels pending builds that depend on it.
