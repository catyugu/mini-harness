# Add a UI component

English | [中文](adding-a-ui-component.zh.md)

Start with [Workbench](../../examples/workbench/README.md). The [panel](../../examples/workbench/src/panel.tsx) contributes a page, a dialog, a settings section and a message action. The [composer](../../examples/workbench/src/composer.tsx) changes the editor without replacing conversation state.

## Choose an owner

Use [Layout](../../packages/client/ui-layout/README.md) for pages, dialogs and tabs, [Conversation](../../packages/conversation/conversation/README.md) for message actions and drafts, and [Slots](../../packages/client/ui-slots/README.md) for declared outlets. Import controls from `@catyugu/mini-harness/ui-primitives`. Register observable sources, callbacks and locale in setup. Use `miniSlots.inject` to wait for optional outlets and the view signal to release view-specific work.

## Publish the browser entry

Compile the Host with TypeScript. Bundle browser code and CSS using the [Vite preset](../../examples/workbench/vite.config.mjs). Export `./host` as `./dist/host.js` and `./frontend/browser` under the `browser` condition as `./dist/browser/browser.js`. The Host validates `replaceComposer` and contributes its built module through `contributeFrontend`. Do not import Host code into the browser.

## Verify removal

Open **Example panel → Preview**, then use an assistant message as a draft. Turn on `replaceComposer` and verify the lower priority number selects the alternative `conversation.editor`. The editor replaces the text surface, not the shared form or its controls. Switch conversations, add a file, disable the entry and confirm the original editor resumes with the same draft and attachment. Check keyboard focus, scrolling and narrow layouts; re-enabling must not duplicate controls or listeners.

## Find the slots of a factory

Open `factories/files.tree` in Document to see its scope, `DirectoryProps` and the data its `accessory` receives. Follow `modules/files/frontend/browser/DirectoryProps` when you need the input shape. A child slot belongs to that factory occurrence; do not register it as a global slot.
