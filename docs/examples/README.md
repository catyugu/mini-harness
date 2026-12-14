# Plugin examples

The examples use public `@catyugu/mini-harness/*` imports. From the repository, run `pnpm run build` to compile all examples except the independently built Task notes package. The compiler writes JavaScript beside the staged `src/` files under `dist/docs/examples/`. Independent npm builds instead use the published presets to emit to `dist/` and `dist/browser/`.

Add the compiled files to a Profile's `cordis.patch.yml`. Use `name` for all entries. Build Client examples as ESM and export their executable browser modules before installing the packages into the Profile. See [Plugin packaging](../plugins.md#browser-entries). The [creation walkthrough](../cookbook/creating-a-plugin.md) shows how to initialize a Profile and start and remove entries.

| Example                                                                                               | What it demonstrates                                                                    | Activation                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Greeting service](greeting-service/src/plugin.ts) and [Greeting route](greeting-route/src/plugin.ts) | Typed service, native configuration and an HTTP route                                   | Declare both `plugin.js` files with `name`. The authenticated route is `GET /api/greeting/hello/mini-harness`.                                            |
| [Model provider](model-provider/src/plugin.ts)                                                        | Model discovery and a deterministic streaming adapter                                   | Declare `plugin.js` with `name`, then select **Example echo**. See the [provider cookbook](../cookbook/adding-a-model-provider.md).                       |
| [Process preview](process-preview/src/plugin.ts)                                                      | Replacing the process service while keeping the shell tool                              | Disable `process` and declare `plugin.js` with `name` in the same layer. Keep Terminal enabled. The example previews commands without spawning a process. |
| [Scoped greeting](scoped-tool/src/plugin.ts)                                                          | A session-scoped tool and its display transform                                         | Enable Greeting service at the application level. Declare the tool's `plugin.js` under an existing `session:<id>` scope.                                  |
| [Example panel](browser-panel/src/web.tsx)                                                            | A page, dialog, settings category, message action and optional composer replacement     | Install the package with Host and Client exports, then declare its name. See the [UI cookbook](../cookbook/adding-a-ui-component.md).                     |
| [Task notes](task-notes/README.md)                                                                    | A standalone TypeScript plugin using sessions, runs, routes, settings, data and secrets | Build and install the example, then declare its `./host` export.                                                                                          |

For a scoped example, declare child Entries under the scope binding plugin in [scoped composition](../scoped-providers.md). These examples demonstrate contracts; they do not scan or activate themselves.

## Independent frontend

Copy [Workbench](workbench/) to a separate npm project. Install its dependencies using the compatible mini-harness distribution, then run `npm run build` and `npm pack`. Install the resulting `mini-harness-example-workbench-1.0.0.tgz` into an initialized Web Profile with `mini-harness plugin --profile docs-example add ./mini-harness-example-workbench-1.0.0.tgz`.

```yaml
- insert:
    - id: workbench
      name: mini-harness-example-workbench/frontend/browser
      runtime: browser
```

There is no Node entry or forwarding plugin. Vite owns the output and the Profile owns the selection. The same packed test builds this exact configuration and replaces the built-in root while preserving the draft.

## Independently installed remote service

[Contract](remote-service/src/probe-contract.ts), [Host provider](remote-service/src/probe.ts) and [Client consumer](remote-service/src/probe-consumer.ts) form an ordinary typed service. Build the provider with TypeScript, exporting the emitted `probe.js` from its npm package. Build the consumer with the browser preset, exporting the resulting `./frontend/probe` browser module. Both builds use the same browser-safe contract source (it can also be a normal npm dependency bundled into the consumer rather than an externalized shared peer). Select the provider by its public module address and select the consumer independently with `runtime: browser`. No shared-library selection is required for the contract: compatibility is structural, not JavaScript object identity. The existing installed-package verification builds these exact sources in separate npm packages and toggles their lifetimes.

## Verification

The normal build compiles the in-repository examples against the public declarations. [Composition tests](../../test/plugins/composition.test.ts) exercise the greeting and scoped examples. [Package verification](../../scripts/check-package.ts) builds Task notes and selected browser/service examples in an independent project against the installed tarball, then checks activation and removal. This does not imply that every example is exercised by every check. See [development](../development.md) for commands.

- [Run strategy](run-strategy/src/plugin.ts) supplies a scoped `harnessRunExecution` service using durable input admission and the shared execution boundary.
- [Workbench](workbench/src/web.tsx) owns its layout and renders the same run projection and draft as the default conversation. Its lower numeric `app.root` priority takes over while the default layout is still registered. For a live switch, enable Workbench and wait for its view before disabling the default layout; restore the default root registration before unloading Workbench when switching back.
- [Conversation policy](conversation-policy/src/plugin.ts) replaces the default tool policy and contributes model context. Its browser control uses the same composer outlet as the default permissions selector.
