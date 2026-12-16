# Create a plugin

This walkthrough activates a service provider and a route consumer from one [greeting package](../../examples/greeting-service/). Both entries use public `@catyugu/mini-harness/*` imports.

## 1. Build the package

Copy [greeting-service](../../examples/greeting-service/) outside the checkout. Follow the [build and install steps](../../examples/README.md#build-and-install) to pack the project and initialize an unused Web Profile, then install the tarball:

```sh
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

## 2. Declare the contract

The [provider](../../examples/greeting-service/src/index.ts) augments the public Cordis `Context` with an `exampleGreeting` service, exports `provide = ['exampleGreeting']`, and supplies the value in `apply` through `ctx.provide`. Its native `Config` schema defines a `prefix` default.

The [route consumer](../../examples/greeting-service/src/route.ts) exports `inject = ['exampleGreeting', 'harnessRoutes']`. It exposes `GET /api/greeting/hello/:name` through the typed [remote contract](../../examples/greeting-service/src/remote.ts). The route follows the consumer's lifetime. Required dependencies determine activation; listing a plugin earlier in YAML is not a substitute for `inject`.

Use the same shape for your own capability. Import types from the [declared package exports](../plugins.md), give shared state one service owner, and bind registrations and async work to [Cordis lifetimes](../cordis.md).

## 3. Activate the entries

Add the package's public module addresses to `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: greeting-service
      name: mini-harness-example-greeting-service
      config:
        prefix: Hello
    - id: greeting-route
      name: mini-harness-example-greeting-service/route
```

Start the Profile.

```sh
mini-harness docs-example --no-open
```

Open the printed URL. Plugins should show both entries as active. An authenticated request to `GET /api/greeting/hello/mini-harness` returns `{"greeting":"Hello, mini-harness"}`. See [Transport](../../packages/transport/README.md) for authenticated clients and route semantics.

## 4. Check configuration and cleanup

While the example runs, send an authenticated `PATCH /api/settings` request with `{"patches":[{"id":"greeting-service","config":{"prefix":"Hi"}}]}`. The provider restarts and Cordis remounts the route consumer. To expose a GUI switch for this example, add `greeting-service` to `miniHarness.profile.toggles` in the Profile's `package.json` before starting. Disable the provider from the Plugins page. The consumer waits for its dependency and its route disappears. Re-enable the provider to restore the service and route. Finally run `mini-harness stop`.

The [composition tests](../../test/plugins/composition.test.ts) cover replacement and disposal with local fixtures. [Package verification](../../scripts/check-package.ts) builds and exercises the published example. When adapting it, check the corresponding visible behavior and failure path.

## 5. Package or extend it

An installed npm dependency still needs an explicit Profile entry. Declare server exports, lifetime-owned frontend contributions and browser assets as described in [plugin packaging](../plugins.md); use [Profiles](../profiles.md) for dependency installation and scoped activation. Publish compiled JavaScript rather than loading `.ts` files as plugin entries.

Continue with [tools](adding-a-tool.md), [model providers](adding-a-model-provider.md), [child runs](adding-a-subagent-provider.md), [UI contributions](adding-a-ui-component.md), or [settings](adding-a-settings-page.md).
