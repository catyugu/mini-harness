# Plugin examples

Each directory is a complete npm project. Copy just one outside the repository; none imports another example or requires workspace packages.

- [Greeting service](greeting-service/) gives one Cordis service to an HTTP route and a session tool. Start here for Host plugins.
- [Model provider](model-provider/) streams a local echo response without an API key. Compare a transport override with a replacement Run.
- [Task notes](task-notes/) saves progress in a conversation and renders it in the browser. It includes configuration, locale metadata, storage and child runs.
- [Workbench](workbench/) adds a panel and an optional composer to the default UI, or supplies its own browser root.

## Build and install

With Node.js 22.19 or newer and a compatible `mini-harness` CLI, run these commands inside the copied project:

```sh
npm install
npm run build
npm pack
```

To test an unpublished version, use `npm install --no-save /path/to/mini-harness.tgz` in place of `npm install`. The package's build uses the installed TypeScript preset and, for browser code, the Vite preset.

Initialize a fresh Web Profile once. **Use an unused name**: `--from-default-profile` replaces that Profile directory.

```sh
mini-harness docs-example --from-default-profile web --dump-config
```

Run the project's `plugin add` command, append its YAML to `~/.mini-harness/profiles/docs-example/cordis.patch.yml`, then start `mini-harness docs-example`. Installation makes a package available; only its declared Entries activate. Stop with `mini-harness stop` before removing a package with `mini-harness docs-example plugin remove <package-name>`.

## Repository checks

The product build ships the example projects as source. [`pnpm run test:examples`](../scripts/check-package.ts) builds and packs all four from the installed distribution and checks that they work as local Web Profile plugins. It covers Profile CLI installation and removal, as well as Workbench panel teardown and draft preservation. See [development](../docs/development.md#distribution) for setup.
