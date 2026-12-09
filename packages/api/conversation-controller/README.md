# Conversation Controller

The Host-facing remote controller exposes the session catalog, search, history snapshots and live replay through Transport. It consumes Sessions and Conversation Execution, owns no conversation or run state, and never imports Client modules. Its shared DTOs describe the wire contract. The client entry is declared by metadata and mounted in the independent browser Cordis graph.

[Conversation](../../client/conversation/README.md) owns browser projections, drafts and rendering. See [Conversation Execution](../../conversation/conversation-execution/README.md) for the authoritative execution domain.
