# Greeting service

Build and pack this directory with the [example setup](../README.md#build-and-install). Install the tarball in the initialized Web Profile:

```sh
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

Add both Entries to the Profile patch:

```yaml
- insert:
    - id: greeting-service
      name: mini-harness-example-greeting-service
      config:
        prefix: Hello
    - id: greeting-route
      name: mini-harness-example-greeting-service/route
```

Start `mini-harness docs-example`. An authenticated `GET /api/greeting/hello/Harness` returns `{"greeting":"Hello, Harness"}`. Disable the [service](src/index.ts) and the [route](src/route.ts) disappears; restore it and Cordis remounts the consumer. A browser plugin can import `greetingRemote` from `mini-harness-example-greeting-service/remote` and inject `remote.example/greeting` using the [shared contract](src/remote.ts).

To add the [scoped tool](src/tool.ts), put this Entry in an existing session group's `config` under [scoped composition](../../docs/scoped-providers.md):

```yaml
- id: scoped-tool
  name: mini-harness-example-greeting-service/tool
```

The tool `scoped_greeting` greets the owning session. A separate presentation hook displays “Greeting returned.” without changing the model's result. Sibling sessions do not receive the tool.
