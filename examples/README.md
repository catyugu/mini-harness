# Plugin examples

English | [中文](README.zh.md)

Each directory is an independent pnpm project. Copy one outside the checkout. The installed release contains source, not prebuilt example plugins.

- [Greeting service](greeting-service/README.md): connect a service to a route and a session tool.
- [Model provider](model-provider/README.md): compare a local echo model, a transport override and a replacement Run.
- [Task notes](task-notes/README.md): persist progress, expose settings and render records in two languages.
- [Workbench](workbench/README.md): add a panel, replace the editor or provide the browser root.

## Build and install

Use Node.js 22.19 or newer. Use independent package files: a Host that serves browser assets rejects files hard-linked to another package or to the pnpm store. In the copy, run:

```sh
pnpm install --config.package-import-method=clone-or-copy
pnpm run build
pnpm pack
```

For an unpublished release, replace the first command with `pnpm add -D --config.package-import-method=clone-or-copy /path/to/mini-harness.tgz`. This adds a development dependency without changing the published `peerDependencies` range. Use the matching CLI. The TypeScript preset and, for browser code, the Vite preset come from the installed package.

Use an unused Profile name. **This command replaces the entire named Profile directory.** Run it once, not for each plugin you add to the same Profile.

```sh
mini-harness docs-example --from-default-profile web --dump-config
```

Follow the example README to install its tarball. The model provider declares its own bundle. For examples without one, add the shown YAML to `~/.mini-harness/profiles/docs-example/cordis.patch.yml` and remove those entries before uninstalling. Start with `mini-harness docs-example`; stop the instance before uninstalling.

The repository’s `pnpm run test:examples` builds, packs and installs the four projects as extra local plugins against the installed release. [Create a plugin](../docs/cookbook/creating-a-plugin.md) explains what to change when adapting one.
