# Greeting service

English | [中文](README.zh.md)

This project connects a Cordis service to an HTTP route and a session tool. Copy the directory outside the repository. Use Node.js 22.19 or newer and a matching CLI. Run `pnpm install --config.package-import-method=clone-or-copy`, `pnpm run build` and `pnpm pack` in the copy. For an unpublished release, use [the local tarball command](../README.md) instead of the first command.

## Enable the route

Use an unused Profile name. **Initialization replaces the named Profile directory.**

```sh
mini-harness docs-example --from-default-profile web --dump-config
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

Replace the initial `[]` in `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: greeting-service
      name: mini-harness-example-greeting-service
      config:
        prefix: Hello
    - id: greeting-route
      name: mini-harness-example-greeting-service/route
```

Start `mini-harness docs-example`. An authenticated `GET /api/greeting/hello/Harness` returns `{"greeting":"Hello, Harness"}`. Disable the [service](src/index.ts) and the [route](src/route.ts) disappears. Restore the service to remount the consumer. Browser clients import `greetingRemote` from `mini-harness-example-greeting-service/remote` using the [shared contract](src/remote.ts).

## Activate the scoped tool

The [source](src/tool.ts) at `src/tool.ts` builds to `dist/tool.js`, exported as `./tool`. Put the following entry **inside an existing session group’s** `config`, not at the Profile root. The plugin requires the greeting service and a matching session scope.

```yaml
- id: scoped-tool
  name: mini-harness-example-greeting-service/tool
```

`scoped_greeting` greets the owning session. The display hook shows “Greeting returned.” without changing the model result. Sibling sessions do not see the tool. To look it up from a route, [resolve the target session](../../docs/scoped-providers.md) and call `target.get('harnessTools')?.list(id)`. Passing that session’s ID to the root service does not expose `scoped_greeting`. [Add a tool](../../docs/cookbook/adding-a-tool.md) shows how to replace it with a tool that needs no session.

Remove the group entry and the two Profile entries, run `mini-harness stop`, then `mini-harness docs-example plugin remove mini-harness-example-greeting-service`.

Run `pnpm test` in the installed copy to exercise the [session factory](test.ts) with a real registry: it skips other session IDs, sees caller-scoped overrides and becomes unavailable on unload. The plugin skips child sessions. The same test file also uses `fixture` and `sendRun` from the installed package to run a session against a local model.
