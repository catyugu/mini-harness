# Documentation

English | [中文](README.zh.md)

English and Simplified Chinese are maintained together. Use the link below each title to switch without changing topics. In the installed [Documentation tool](../packages/documentation/README.md), start with an empty call for the version or use a language-prefixed address such as `zh/services/harnessTools` or `en/modules/tools/ToolPort`. Follow the returned address to continue.

## Use mini-harness

- [Install, start, work with conversations and stop](user/getting-started.md)
- [Configuration ownership](configuration.md) and [Profile syntax](profiles.md)
- [Headless](../packages/app/headless/README.md) and [security](../SECURITY.md)

## Extend mini-harness

- [Create a plugin](cookbook/creating-a-plugin.md), [package it](plugins.md) and [run the examples](../examples/README.md).
- [Add a tool](cookbook/adding-a-tool.md), [connect a model](cookbook/adding-a-model-provider.md) or [delegate to a child](cookbook/adding-a-subagent-provider.md).
- [Add a UI component](cookbook/adding-a-ui-component.md) or [a settings page](cookbook/adding-a-settings-page.md).

## System reference

- [Architecture and terminology](architecture.md), [package index](packages.md) and [Cordis](cordis.md)
- [Composition](subsystems/composition.md), [scoped providers](scoped-providers.md) and [execution](subsystems/execution.md)
- [Sessions and workspaces](subsystems/sessions.md) and [native storage](session-log.md)
- [Browser composition](subsystems/frontend.md) and [transport](subsystems/transport.md)

## Maintaining the repository

In a checkout, follow `CONTRIBUTING.md` and `docs/AGENTS.md`. Review both texts and commands before `pnpm run doc-sync --write <pair>`. Run `pnpm run doc-sync --list` for status, `pnpm run doc-sync` for all pairs and `pnpm run check:i18n` for runtime dictionaries. These checks need no product build; digests do not certify translation quality.
