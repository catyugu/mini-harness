# Workbench

English | [中文](README.zh.md)

Use Node.js 22.19 or newer and a matching CLI. Copy this project outside the repository, run `pnpm install --config.package-import-method=clone-or-copy`, `pnpm run build` and `pnpm pack`, then [initialize an unused Web Profile](../README.md). **Initialization overwrites a Profile with the same name.**

```sh
mini-harness docs-example plugin add ./mini-harness-example-workbench-1.0.0.tgz
```

## Extend the default layout

Replace the initial `[]` in `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: browser-panel
      name: mini-harness-example-workbench/host
      config:
        replaceComposer: true
```

Start `mini-harness docs-example`. The [Host](src/host.ts) selects the [panel](src/panel.tsx) from the browser build. Open **Example panel → Preview**, try the settings section and use a message as a draft. With `replaceComposer` enabled, type in the [replacement editor](src/composer.tsx) and attach a file using the shared toolbar if File Upload is enabled. The replacement owns only the text surface. Disable the entry: the default editor comes back with both intact.

## Replace the browser root

Alternatively, use this independent browser entry. It needs neither the panel nor its Host:

```yaml
- insert:
    - id: workbench
      name: mini-harness-example-workbench/frontend/workbench
      runtime: browser
```

The [workbench](src/web.tsx) renders history and sends the shared draft. Its smaller `app.root` priority wins. Wait for **Example workbench** before disabling the default layout. Restore the layout before removing the workbench.

The [Vite configuration](vite.config.mjs) builds `./frontend/browser` and `./frontend/workbench` under `dist/browser/`. Each entry owns its lifetime. See [Add a UI component](../../docs/cookbook/adding-a-ui-component.md). Remove the entries, run `mini-harness stop` and then `mini-harness docs-example plugin remove mini-harness-example-workbench`.
