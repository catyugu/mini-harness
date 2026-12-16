# mini-harness

A minimal local Web harness with a native Agent, shipped as one npm package. Applications compose through a [vendored Cordis runtime](vendor/cordis/README.md) shared by server and browser.

## Start

Public alpha: public module contracts, configuration and stored data formats may change incompatibly before 1.0. CI builds and runs Node.js 22 and 24 tests on Windows, Linux and macOS.

Requires Node.js 22.19 or later.

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

Configure a provider in Settings → Model, register a workspace and start a conversation. One Pi plugin supplies native providers and custom connections, each managed independently in Model settings. Settings → General offers English and Chinese; the language preference is shared through the Harness Home patch. The detached command prints the local URL. See the [user guide](docs/user/getting-started.md) for installation, process controls, tools, skills, permissions and conversation management.

**Security:** mini-harness runs locally without a sandbox. Shell commands and trusted plugins have the operating-system permissions of your account. Review the [security model](SECURITY.md) before using it with sensitive files or credentials.

## Documentation

- [Documentation index](docs/README.md)
- [Configuration and Profiles](docs/configuration.md)
- [Architecture](docs/architecture.md) and [package index](docs/packages.md)
- [Plugin development](docs/cookbook/creating-a-plugin.md), [plugin packaging](docs/plugins.md) and [examples](docs/examples/README.md)
- [Development](docs/development.md) and [contributing](CONTRIBUTING.md)
- [Security and trust model](SECURITY.md)

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
