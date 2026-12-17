# Replace a built-in provider

English | [中文](replacing-a-provider.zh.md)

Install the [echo example](../../examples/model-provider/README.md) in a disposable Profile. Select **Example echo** and send `Hello`: the normal Run returns `Echo: Hello`. Now replace only `services/harnessRunExecution` for that session.

Use the session's actual ID in a [scoped group](../scoped-providers.md). Set `isolate: { harnessRunExecution: true }` and set its `config` to `[{ id: echo-run, name: mini-harness-example-model-provider/run }]` together. The [replacement](../../examples/model-provider/src/run.ts) accepts text and writes the reply without inference. Expect `Scoped echo: Hello` there and the original response in a sibling session.

Remove the entry **and** isolation to restore inheritance. Isolation alone masks the parent. For an application-wide replacement, disable the old provider and enable its successor in the same [Profile edit](../profiles.md). A missing required service rejects the edit.
