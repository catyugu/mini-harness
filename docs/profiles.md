# Profiles

A Profile is a private npm project in `~/.mini-harness/profiles/<name>/` under the selected `MINI_HARNESS_HOME`. Its `cordis.yml` declares the application. The adjacent `package.json` and lockfile manage npm dependencies.

## Select and inspect a Profile

`mini-harness` selects `web` by default. The first launch of `web` or `headless` copies its shipped template. To use an independent composition, create a Profile directory and write its `cordis.yml`.

| Command                                                        | Effect                                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `mini-harness web --no-open`                                   | Start the default Web application without opening a browser              |
| `mini-harness headless --prompt "Summarize this workspace"`    | Run one Agent request using the recent model                             |
| `mini-harness rescue --from-default-profile web --dump-config` | Replace `rescue` with the shipped Web template and print its composition |
| `mini-harness rescue --patch ./extra.yml`                      | Apply a temporary overlay for one launch                                 |
| `mini-harness rescue --dump-default-config`                    | Print the included bundles before applying the user file or CLI overlays |
| `mini-harness --dump-config-schema`                            | Print the YAML envelope schema                                           |

`--from-default-profile` replaces the selected Profile directory and its local dependencies. Session data and credentials outside that directory survive. `--dump-config` reads declarations without importing plugin modules or applying their native schema defaults. `--detached` requires `detached: true` in the composition.

## Compose bundles and entries

```yaml
include:
  - mini-harness/profiles/base.yml
  - mini-harness/profiles/web.yml
  - ./local-tools.yml

plugins:
  - id: subagents
    disabled: true
  - id: greeting
    module: '@example/greeting'
    config:
      prefix: Hello
  - id: local-worker
    module: ./plugins/worker.mjs
  - id: indicator
    browser: '@example/indicator/client'
```

Includes use the same resolution rules as modules. Give local file references an explicit `./`, `../`, or absolute path. For npm packages, export their YAML or plugin files from `package.json` and use the package name or its exported subpath. File and package references resolve from the YAML where they were declared. `mini-harness/plugins/*` and `mini-harness/profiles/*` resolve from the running installation. The Web template composes `base.yml` and `web.yml`. The Headless template composes `base.yml` and `headless.yml`.

Includes apply in order before the file that declares them. CLI `--patch` files apply in argument order after the user file. An ID identifies an entry within its containing list. Layers merge entries by ID, including the entries of a group or resource scope. A later `isolate` list replaces the earlier list. A supplied `config` replaces the entire lower-layer configuration. Omit `config` to inherit it, or use `config: {}` to use the plugin's defaults. Settings controls patch individual fields of the currently accepted declaration inside a single transaction. Remove a local override to inherit an included value. Use `remove: true` with an Entry ID to delete its declaration and descendants; a removal marker is retained only if it masks an included declaration. A later layer may declare that ID again, starting a new Entry. Cyclic includes, YAML aliases and executable tags are rejected.

| Entry field  | Meaning                                                                   |
| ------------ | ------------------------------------------------------------------------- |
| `id`         | Required stable identity within the containing list.                      |
| `module`     | Server Cordis module specifier.                                           |
| `browser`    | Browser module specifier or `false` to suppress publication.              |
| `browserFor` | Publish this adapter's browser companion under another server Entry's ID. |
| `styles`     | Ordered browser stylesheet specifiers.                                    |
| `disabled`   | Keep the declaration without loading the entry.                           |
| `required`   | Require the server Entry to be active after startup and Profile edits.    |
| `live`       | Apply accepted configuration in place by default.                         |
| `config`     | Plugin-specific data validated by native `Config` on activation.          |
| `inject`     | Additional Cordis service dependencies for a server plugin.               |
| `isolate`    | Start the Entry in fresh Cordis slots for the named services.             |
| `entries`    | Child server Entries for a group or composition-owning plugin.            |
| `remove`     | Delete an Entry by ID, including its children.                            |

The Web bundle adds adapters alongside the shared domain plugins. An adapter consumes the domain service through Cordis injection and can use `browserFor` to attach its browser UI to the domain's stable ID and settings. A browser-only entry runs in the browser's Cordis runtime. A paired entry exposes the server fields named by its configuration owner's `metadata.publicConfig`. See [Plugin SDK](plugins.md).

Use a group when related server plugins need to share isolated services. Child entries can contain their own groups. The group Fiber owns the lifetime of its descendants.

```yaml
plugins:
  - id: examples
    module: cordis:group
    isolate: [exampleGreeting]
    entries:
      - id: greeting
        module: '@example/greeting'
      - id: consumer
        module: '@example/consumer'
        inject: [exampleGreeting]
```

Resource-bound groups use the same Entry list. See [Scoped providers](scoped-providers.md).

## Install and update packages

Stop the instance and use npm through the Profile's package environment. Add the installed module or bundle to YAML to activate it.

```sh
mini-harness stop
mini-harness plugin --profile rescue add @example/greeting
```

The package command also accepts `update`, `remove`, local directories, tarballs and standard npm options. Lifecycle scripts are disabled by default. Set `--ignore-scripts=false` to opt in. Remove declarations for a dependency before booting after uninstall.

## Live configuration

The application writes accepted edits directly to the corresponding declaration in `cordis.yml`. A rejected update leaves the previous runtime configuration and the user file in place. Manual YAML edits take effect on the next launch. CLI overlays are temporary. Entries covered by a CLI overlay cannot be edited through the application while the overlay is active.

A native `internal/update` listener can handle or reject a candidate. Otherwise a non-live update restarts the affected activation, and a live update preserves it. Cordis manages the consumers of changed services. [Cordis lifecycle](cordis.md)
