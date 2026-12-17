# Tool presentation

English | [中文](README.zh.md)

The `tool-presentation/host` activation projects live and saved facts through `conversation/tool-display` and contributes its browser companion. Disable it to remove cards, not execution facts, model results or persisted data. Re-enabling reconstructs cards with the original Run and call identities. The actual Profile entry owns each instance.

The generic view registers under `conversation.record` and owns the keyed `conversation.tool-view` outlet. Specialized plugins contribute there. Withdrawal releases child views. Without a specialization the renderer uses `ToolCard`.

Import `ToolCard`, `ToolOutput`, `toolView` and `ToolView` from `@catyugu/mini-harness/tool-presentation/frontend/browser` as in [Task notes](../../examples/task-notes/src/web.tsx). The card owns local disclosure only. Features own actions, subscriptions, translations and specialized output. The record supplies text and images, with streamed text shown before final content. Conversation owns ordering and surrounding layout.
