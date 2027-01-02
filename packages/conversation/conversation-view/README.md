# conversation-view

English | [中文](README.zh.md)

Renders the transcript and composer from the browser services. Contribute a footer or editor through the client slot contract; do not import the page implementation to declare a contribution.

- `@catyugu/mini-harness/conversation-view/client`: the browser-safe `composerSlot` descriptor and the `MessageFooterTarget` and `MessageFooterContext` types. Contribute actions to `composerSlot.name`; the view mounts that same declaration.
- Browser: `@catyugu/mini-harness/conversation-view/frontend/browser`.

All workspaces appear side by side at the root, even for nested directories. Drag conversations within a workspace or under the same parent to reorder them with their subtrees. This browser remembers the order and puts new conversations first. Clear the search and exit bulk selection to drag. Bulk selection acts only on the current search results, not their display-only ancestors. Deletion is permanent and includes descendants even if hidden. A rejected deletion restores the original visit unless you navigated elsewhere.
