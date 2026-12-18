# conversation-view

English | [中文](README.zh.md)

Renders the transcript and composer from the browser services. Contribute a footer or editor through the client slot contract; do not import the page implementation to declare a contribution.

- `@catyugu/mini-harness/conversation-view/client`: the browser-safe `composerSlot` descriptor and the `MessageFooterTarget` and `MessageFooterContext` types. Contribute actions to `composerSlot.name`; the view mounts that same declaration.
- Browser: `@catyugu/mini-harness/conversation-view/frontend/browser`.
