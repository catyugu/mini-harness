# Plugin examples

English | [中文](README.zh.md)

Each directory is an independent npm project. Copy one outside the checkout. The installed release contains source, not prebuilt example plugins.

- [Greeting service](greeting-service/README.md): connect a service to a route and a session tool.
- [Model provider](model-provider/README.md): compare a local echo model, a transport override and a replacement Run.
- [Task notes](task-notes/README.md): persist progress, expose settings and render records in two languages.
- [Workbench](workbench/README.md): add a panel, replace the editor or provide the browser root.

## Build and install

Use Node.js 22.19 or newer. In the copy, run:

```sh
npm install
npm run build
npm pack
```

For an unpublished release, replace the first command with `npm install --no-save /path/to/mini-harness.tgz`. Omitting `--no-save` can replace the `peerDependencies` range with a local path that the target Profile cannot resolve. Use the matching CLI. The TypeScript preset and, for browser code, the Vite preset come from the installed package.

Use an unused Profile name. **This command replaces the entire named Profile directory.** Run it once, not for each plugin you add to the same Profile.

```sh
mini-harness docs-example --from-default-profile web --dump-config
```

Follow the chosen README to install the tarball. Installation alone does not activate entries. Write the example YAML to `~/.mini-harness/profiles/docs-example/cordis.patch.yml`, replacing the initial `[]` or adding items to the existing sequence. Adjust the root if you set `MINI_HARNESS_HOME`. Start with `mini-harness docs-example`. For removal, delete the entries first, stop the instance, then uninstall the package.

The repository’s `pnpm run test:examples` builds, packs and installs the four projects as extra local plugins against the installed release. [Create a plugin](../docs/cookbook/creating-a-plugin.md) explains what to change when adapting one.
