# Add a UI component

The browser runs its own Cordis graph. Start with the build-checked [Example panel](../examples/browser-panel/web.tsx), which contributes a sidebar page, a dialog, a settings category and an assistant-message action. Its optional [composer component](../examples/browser-panel/web/composer.tsx) demonstrates replacing presentation while sharing the existing draft/controller state.

## 1. Choose the owning extension point

Use [UI Layout](../../packages/client/ui-layout/README.md) for pages, dialogs and workspace tabs; [Conversation](../../packages/conversation/conversation/README.md) for message actions, history renderers and composer state; and [UI Slots](../../packages/client/ui-slots/README.md) for a declared outlet. The [frontend reference](../subsystems/frontend.md) maps these owners.

The example injects only the services it uses, imports controls from `@catyugu/mini-harness/ui-primitives`, and registers contributions directly; native registration owns its calling Fiber. Its page and dialog live with the browser plugin. A slot component receives a signal for its selected instance. Declare observable hook sources, explicit callbacks and locale in the registration options; wait for another owner with `miniSlots.inject`. The component reads injected selector hooks, receives locale helpers and uses its signal for view resources.

## 2. Publish the browser entry

Compile the Host against the installed SDK declarations. From the example panel directory, bundle the Client using esbuild. The Host exports the native `Config` that validates `replaceComposer`.

```sh
esbuild web.tsx --bundle --platform=browser --format=esm --splitting --outdir=browser --packages=external --jsx=automatic
```

Export `.` as `./plugin.js` and `./client` as `./browser/web.js` in the package manifest. Install the package into the example Profile using the plugin CLI.

```yaml
- insert:
    - id: example-panel
      name: mini-harness-example-panel
      config:
        replaceComposer: false
```

The panel imports its CSS in the Client source. Esbuild emits `browser/web.css` alongside the entry. See [SDK packaging](../plugins.md) for the publication and shared dependency contract.

## 3. Exercise the contributions

Open **Example panel** in the sidebar and use **Preview** to open its dialog. Open **Settings → Browser panel** for its informational category. On an assistant turn, **Use message in draft** inserts the raw turn text through the existing composer model.

Set `replaceComposer: true` to select the example's renderer for `conversation.composer-view`. Its chain selector elects the alternative presentation at a lower numeric priority while preserving the default editor as the overlay fallback. Type a draft, switch conversations, and remove the example: the standard renderer returns with controller/draft state intact. [UI Slots](../../packages/client/ui-slots/README.md) owns priority, conflict and disposal rules.

## 4. Check layout and disposal

Inspect the component at desktop and mobile widths. Verify keyboard labels/focus, scrolling, and that disabling/re-enabling the entry leaves one set of controls and listeners. Use [browser composition tests](../../test/browser/plugins.spec.ts) for replacement scenarios. Declare shared endpoints and call them with `remoteCall` from `@catyugu/mini-harness/transport/client`, so both wire validation and plugin/caller cancellation are applied.
