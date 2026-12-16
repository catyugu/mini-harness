# Pi provider

English | [中文](README.zh.md)

The base bundle loads one `@catyugu/mini-harness/provider-pi/host`. The application instance exposes Pi’s native chat catalog by default. A scoped instance contributes only explicitly configured connections. Other [model plugins](../models/README.md) work without Pi.

## Configure a connection

Use `providers` for sparse native overrides and independent connections. The key is both the provider identity and its credential namespace:

```yaml
- id: pi
  config:
    providers:
      deepseek:
        enabled: false
      openai:
        baseUrl: https://example.com/v1
      local:
        name: Local API
        api: openai-completions
        baseUrl: http://127.0.0.1:8000/v1
        apiKeyEnv: LOCAL_API_KEY
        models:
          - id: local-model
            name: Local model
            input: [text]
            thinkingLevels: { off: null, low: low, max: ultra }
            contextWindow: 32768
            maxTokens: 4096
```

Omit `models` to inherit native models. An empty array publishes none. Use `templateId` to retain a native protocol and metadata. Independent models use the connection protocol; a mixed native catalog needs a supported compatible protocol. `compat` and `cost` follow Pi’s schemas.

Omitted `thinkingLevels` inherits a template; independent models have no explicit controls by default. A mapping replaces every level. Use `{}` for none, `{ high: deep }` for high alone or `off: null` for the native off behavior. Strings such as `max: ultra` map protocol values. Pi receives no reasoning option for off or an unspecified level. Test actual remote support with a request.

## Edit without losing credentials

Settings → Model edits connections through `provider-admin`. Each save checks that provider’s configuration revision within the Profile transaction. A conflict rejects a stale edit without replacing unrelated providers, private references or header expressions. Restoring native settings removes overrides. Only changed registrations are replaced; unaffected requests continue. Unloading Pi removes its management view and cancels its authentication work, not the generic directory.

Discovery changes the draft only. An entered key wins. A saved custom API key can test an edited endpoint; ambient and native credentials stay with their saved connection. Generic listing never receives OAuth credentials. Listing joins ongoing authentication work and rejects mixed revisions.

Secrets live under `llm-pi-ai/<provider-id>` in `.credentials.yaml`. A blank key preserves the saved value. Disabling a native provider retains its credentials. After a custom connection is removed, the credential is deleted only if no configured Pi instance still references its ID. Profile and credential commits are separate: report cleanup errors and reload before retrying, rather than assuming the configuration rolled back.
