# Workbench

Use the existing conversation state at two different scales. Build and pack this directory with the [example setup](../README.md#build-and-install), then install the tarball:

```sh
mini-harness docs-example plugin add ./mini-harness-example-workbench-1.0.0.tgz
```

## Extend the default layout

Add this to the Web Profile patch and start `mini-harness docs-example`:

```yaml
- insert:
    - id: browser-panel
      name: mini-harness-example-workbench/host
      config:
        replaceComposer: true
```

The [Host](src/host.ts) contributes a [panel](src/panel.tsx) with a sidebar launcher, dialog, settings section and message action. Open **Example panel → Preview**. With `replaceComposer` enabled, type a draft and add a file in the [replacement composer](src/composer.tsx). Disabling the Entry restores the built-in editor with the draft and attachment intact.

## Replace the root instead

This independent browser Entry does not need the panel or its Host:

```yaml
- insert:
    - id: workbench
      name: mini-harness-example-workbench/frontend/workbench
      runtime: browser
```

The [workbench](src/web.tsx) renders session history and sends the shared draft. Its lower numeric `app.root` priority wins while the default layout is present. For a live switch, wait for **Example workbench** before disabling the old layout. Restore the default layout before removing the workbench.

Both browser entries use the same [Vite build](vite.config.mjs). Each has its own activation lifetime; assets remain available while either is active.
