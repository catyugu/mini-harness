# Browser composition

English | [中文](frontend.zh.md)

[Web App](../../packages/app/web-app/README.md) boots a separate browser Cordis graph. The bootstrap selects modules, not view instances. Browser plugins depend on browser services and shared contracts; no Host implementation belongs in their bundles.

## Who owns a view?

- [Theme](../../packages/ui-theme/README.md) supplies tokens. [Primitives](../../packages/client/ui-primitives/README.md) render controls and content. [Slots](../../packages/client/ui-slots/README.md) select contributions and inject typed selectors, commands and [locale](../../packages/client/locale/README.md). Components do not hold Context.
- [Layout](../../packages/client/ui-layout/README.md) owns pages and workspace tabs. [Tool Presentation](../../packages/tool-presentation/README.md) dispatches tool records. [Settings](../../packages/settings/README.md) hosts configuration views; the Profile commits edits.
- [Conversation](../../packages/conversation/conversation/README.md) owns selection and drafts. `miniSessions.acquire(id, signal)` retains a shared session model, not a second history. Selection changes release only that view's claim. Commands can retain it until settlement.

## Workspace views

[Files](../../packages/files/files/README.md) supplies the tree and path completion. [Git Diff](../../packages/git-diff/README.md) reads changes. [File Preview](../../packages/files/file-preview/README.md) chooses tabs or dialogs. Keep restoration descriptors in Layout and resource bytes with their provider. See [Add a UI component](../cookbook/adding-a-ui-component.md).
