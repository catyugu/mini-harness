# mini-harness

English | [中文](README.zh.md)

Run a local agent in a browser or from the command line. One npm package supplies the launcher and default [Cordis](docs/cordis.md) plugins. A [Profile](docs/profiles.md) selects what runs. The public alpha can change contracts, configuration and stored data.

## Start

Use Node.js 22.19 or later. npm installs the harness; install pnpm on `PATH` to manage Profile plugins.

```sh
npm install -g @catyugu/mini-harness@alpha
mini-harness web --detached
```

Open the printed private URL. In **Settings → Model**, configure a provider. Select a model, register a workspace and send a message. **Settings → General** switches English and Simplified Chinese across Profiles. Run `mini-harness status` to list private addresses and IDs, then `mini-harness stop <instance-id>` to stop just that instance. See [daily use](docs/user/getting-started.md).

**There is no sandbox.** Commands and trusted plugins run with your account's permissions. Review [security](SECURITY.md) before working with sensitive files or credentials.

## Extend the installation

Ask the model to open `en/cookbook/adding-a-tool` or `zh/cookbook/adding-a-tool` with `documentation`. The default Web and Headless Profiles include this read-only tool. It reads the installed version's guides, examples and exported declarations, not your workspace or the current plugin status.

- [Documentation](docs/README.md) · [Configuration](docs/configuration.md) · [Architecture](docs/architecture.md)
- [Create a plugin](docs/cookbook/creating-a-plugin.md) · [Add a tool](docs/cookbook/adding-a-tool.md) · [Examples](examples/README.md)

Repository contributors: read `CONTRIBUTING.md` and `docs/AGENTS.md` in the checkout. MIT; see `LICENSE` and `THIRD_PARTY_NOTICES.md`.
