# Plugin examples

The examples use public `mini-harness/*` imports. From the repository, run `pnpm run build` to compile all examples except the independently built Task notes package. The compiler writes JavaScript to `dist/docs/examples/`; the build copies each example's metadata and browser assets there.

Add the compiled files to a Profile's `cordis.yml`. Use `module` for server entries and `browser` for browser entries. The [creation walkthrough](../cookbook/creating-a-plugin.md) shows how to initialize a Profile and start and remove entries.

| Example                                                                                       | What it demonstrates                                                                    | Activation                                                                                                                                                  |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Greeting service](greeting-service/plugin.ts) and [Greeting route](greeting-route/plugin.ts) | Typed service, native configuration and an HTTP route                                   | Declare both `plugin.js` files with `module`. The authenticated route is `GET /api/greeting/hello/mini-harness`.                                            |
| [Model provider](model-provider/plugin.ts)                                                    | Model discovery and a deterministic streaming adapter                                   | Declare `plugin.js` with `module`, then select **Example echo**. See the [provider cookbook](../cookbook/adding-a-model-provider.md).                       |
| [Process preview](process-preview/plugin.ts)                                                  | Replacing the process service while keeping the shell tool                              | Disable `process` and declare `plugin.js` with `module` in the same layer. Keep Terminal enabled. The example previews commands without spawning a process. |
| [Scoped greeting](scoped-tool/plugin.ts)                                                      | A session-scoped tool and its display transform                                         | Enable Greeting service at the application level. Declare the tool's `plugin.js` under an existing `session:<id>` scope.                                    |
| [Example panel](browser-panel/web.ts)                                                         | A page, dialog, settings category, message action and optional composer replacement     | Declare `plugin.js` with `module`. The plugin metadata declares `web.js`. See the [UI cookbook](../cookbook/adding-a-ui-component.md).                      |
| [Task notes](task-notes/README.md)                                                            | A standalone TypeScript plugin using sessions, runs, routes, settings, data and secrets | Build and install the example, then declare its `module` and `browser` exports under one ID.                                                                |

For a scoped example, declare child Entries under the scope binding plugin in [scoped composition](../scoped-providers.md). These examples demonstrate contracts; they do not scan or activate themselves.

## Verification

The normal build compiles the in-repository examples against the public declarations. [Composition tests](../../test/plugins/composition.test.ts) exercise the greeting and scoped examples. [Package verification](../../scripts/check-package.ts) builds Task notes and selected browser/service examples in an independent project against the installed tarball, then checks activation and removal. This does not imply that every example is exercised by every check. See [development](../development.md) for commands.

- [Run strategy](run-strategy/plugin.ts) supplies a scoped `harnessRunExecution` service using the durable inbox and Run replay.
- [Workbench](workbench/web.tsx) owns its layout and renders the same run projection and draft as the default conversation.
- [Conversation policy](conversation-policy/plugin.ts) replaces the default tool policy and contributes model context. Its browser control uses the same composer outlet as the default permissions selector.
