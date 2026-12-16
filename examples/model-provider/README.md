# Local echo provider

Build and pack this directory with the [example setup](../README.md#build-and-install). Install it in the initialized Web Profile:

```sh
mini-harness docs-example plugin add ./mini-harness-example-model-provider-1.0.0.tgz
```

Add the provider to the Profile patch:

```yaml
- insert:
    - id: example-provider
      name: mini-harness-example-model-provider
```

Start `mini-harness docs-example`, select **Example echo** and send `Hello`. The [adapter](src/echo.ts) returns `Echo: Hello` without network access, credentials or inference. Disabling the [provider](src/index.ts) removes `example/echo` from the catalog.

## Compare two scoped replacements

In an existing [session group](../../docs/scoped-providers.md), try one of these at a time:

- Add `{ id: echo-transport, name: mini-harness-example-model-provider/transport }` to the group's `config`. The [transport](src/transport.ts) answers `Scoped model transport` only for `example/echo`. The catalog and normal Run remain in use.
- Set `isolate: { harnessRunExecution: true }` on the group and use `{ id: echo-run, name: mini-harness-example-model-provider/run }` in its `config`. The [Run implementation](src/run.ts) admits the input, records status and answers `Scoped echo: Hello` without calling any model.

Remove the scoped Entry and its isolation to restore the inherited behavior. See the [provider cookbook](../../docs/cookbook/adding-a-model-provider.md) for the stream contract.
