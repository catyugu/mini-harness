# Create a plugin

English | [中文](creating-a-plugin.zh.md)

A plugin is a Cordis module. The same release exports serve built-in and external plugins. Use `@catyugu/mini-harness/*`, never workspace aliases or files inside the installation.

## Start with a working package

Copy [Greeting service](../../examples/greeting-service/README.md) to an empty directory. Follow its build and installation steps with a disposable Web Profile. `pnpm run build` compiles the Host and declarations. Inspect `pnpm pack --dry-run` before installing. A dependency is not an active plugin: declare the module in the Profile patch and inspect the composition with `mini-harness docs-example --dump-config`.

## Declare a service and consumer

The [provider](../../examples/greeting-service/src/index.ts) augments Cordis `Context`, declares `provide = ['exampleGreeting']`, validates the prefix in `Config` and calls `ctx.provide`. The [consumer](../../examples/greeting-service/src/route.ts) declares `inject = ['exampleGreeting', 'harnessRoutes']` before exposing the [shared route](../../examples/greeting-service/src/remote.ts). YAML order cannot replace a dependency declaration.

## Verify the lifetime

Start `mini-harness docs-example --no-open` and open the printed URL. An authenticated `GET /api/greeting/hello/Harness` should return `{"greeting":"Hello, Harness"}`. Change the prefix to `Hi` and confirm the next response changes. Disable the provider; the route disappears while the consumer waits. Restore the provider and verify the route returns exactly once. Remove both entries before uninstalling.

For your own package keep one owner per service, bind effects to its Fiber, and publish compiled JavaScript. Continue with [packaging](../plugins.md), [tools](adding-a-tool.md), [model providers](adding-a-model-provider.md), [child runs](adding-a-subagent-provider.md), [UI](adding-a-ui-component.md) or [settings](adding-a-settings-page.md).
