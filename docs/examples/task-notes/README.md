# Task notes

This standalone TypeScript plugin records progress in the active conversation branch. Its browser entry contributes a settings field and renderers for saved notes and tool results. The server also demonstrates protected plugin storage and a child run with a request-bound wait.

## Build and activate

Copy this directory into an independent npm project. Install the compatible mini-harness peer and dev dependencies, then run `npm run build`. TypeScript checks the Node and browser sources using the published configuration. Vite uses the published preset and writes the browser ESM, styles, and manifest to `dist/browser/`. The Node entry selects the exported `mini-harness-task-notes/frontend/browser` module. The preset derives external dependencies from the package's peers. The output directory and generated resource information are private to the example.

```sh
npm install
npm run build
mini-harness docs-task-notes --from-default-profile web --dump-config
```

Use a fresh Profile name because `--from-default-profile` replaces the selected directory. Install the compiled package into that Profile:

```sh
mini-harness plugin --profile docs-task-notes add /absolute/path/to/task-notes
```

Add this insert patch to `~/.mini-harness/profiles/docs-task-notes/cordis.patch.yml`:

```yaml
- insert:
    - id: task-notes
      name: mini-harness-task-notes/host
```

Keep the Entry ID `task-notes` for this example because its server records use that explicit owner. Start with `mini-harness --profile docs-task-notes`. Configure a tool-capable model, send a parent conversation message, and ask it to save a task note. Change **Task note label** under Settings → Task notes; new notes use the accepted label. A blank label is rejected.

## Try the server capabilities

These authenticated endpoints are relative to `/api/extensions/task-notes`. [Transport](../../../packages/transport/README.md) documents the request contract.

| Method and path          | Input and effect                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PUT /credential`        | Accepts a nonempty `token`, stores it with the plugin secrets service and reports credential presence.                                                             |
| `GET /smoke`             | Reports the current label, instance setup state and credential presence.                                                                                           |
| `POST /follow-up`        | Accepts `parentId` and `message`. Resolves the parent's committed model, creates a child and waits for its result. Returns `childId`, `runId`, Run state and text. |
| `POST /cancel-follow-up` | Accepts `runId`. Cancels an active follow-up started by this plugin while its request is waiting. Reports whether cancellation was requested.                      |

The follow-up route passes its request signal to Tasks. Closing that request ends the wait. The child Run continues in its own conversation. The [child-run cookbook](../../cookbook/adding-a-subagent-provider.md) explains how to select the required lifetime.

Disable the plugin to release its tool, routes and browser contributions. Previously committed records remain in the conversation; the history view falls back to their saved display metadata after the custom renderer is removed. Stop the example with `mini-harness stop`.

## Read the implementation

[plugin.ts](src/plugin.ts) contains the schema, scoped tool factory, prompt contribution, private data/secrets and route examples. [web.tsx](src/web.tsx) binds the Entry configuration and registers record/tool renderers. [locale/en.json](locale/en.json) supplies optional catalog metadata through the package export. No private workspace imports are required.

The existing package verification builds this example against the installed package, packs it, installs it into a Profile and verifies activation, configuration, execution and removal. See [development](../../development.md) for the `pack:check` command and [plugin packaging](../../plugins.md) when adapting the example.
