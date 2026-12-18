# browser-profile

English | [中文](README.zh.md)

Defines the browser bootstrap snapshot, including published modules and service descriptions, and the shutdown endpoint. It does not install plugins or open connections.

- Node and Browser: `@catyugu/mini-harness/browser-profile/shared` (`BrowserEntry`, `PublicPluginConfig`).

The browser provides read-only configuration and plugin-failure projections at startup. Type contract: `@catyugu/mini-harness/browser-profile/client`.
