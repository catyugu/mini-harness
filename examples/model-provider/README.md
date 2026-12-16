# Local echo provider

English | [中文](README.zh.md)

Use Node.js 22.19 or newer and a matching CLI. Copy this project outside the repository, run `npm install`, `npm run build` and `npm pack`, then [initialize an unused Web Profile](../README.md). **Initialization overwrites a Profile with the same name.**

```sh
mini-harness docs-example plugin add ./mini-harness-example-model-provider-1.0.0.tgz
```

Replace the initial `[]` in `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: example-provider
      name: mini-harness-example-model-provider
```

Start `mini-harness docs-example`. Select **Example echo** and send `Hello`. The [adapter](src/echo.ts) replies `Echo: Hello` without network access, credentials or inference. Disable the [provider](src/index.ts) and `example/echo` disappears from the catalog. The root export loads `dist/index.js` after the build.

## What changes in a session?

In an existing [session group](../../docs/scoped-providers.md), try one entry at a time:

- Add `{ id: echo-transport, name: mini-harness-example-model-provider/transport }` to the group’s `config`. The [transport](src/transport.ts) answers `Scoped model transport` only for `example/echo`. The catalog and normal Run remain in use.
- Set `isolate: { harnessRunExecution: true }` on the group, then put `{ id: echo-run, name: mini-harness-example-model-provider/run }` in its `config`. The [Run implementation](src/run.ts) admits input, records status and returns `Scoped echo: Hello` without calling a model.

Remove the scoped entry and isolation to restore inheritance. Remove the provider entry, run `mini-harness stop` and then `mini-harness docs-example plugin remove mini-harness-example-model-provider`. See [Add a model provider](../../docs/cookbook/adding-a-model-provider.md) for the stream contract.
