# Prompt

Owns the scoped system prompt registry. Its public contract is `@catyugu/mini-harness/prompt`; named sections are selected by scope and priority, then rendered by order.

Register a section directly through the service, without an outer effect. Removal is bound to the caller and any distinct explicitly delegated Fiber; pending builds are cancelled if a selected section is withdrawn.
