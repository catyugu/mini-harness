# Profiles

A Profile is a private npm project under `$MINI_HARNESS_HOME/profiles/<name>/` (default home: `~/.mini-harness`). Its `package.json` selects ordered bundles, and `cordis.patch.yml` contains the user's Cordis patches. The manifest and lockfile also manage npm dependencies.

## Select and inspect

The first launch of `web` or `headless` creates a manifest from the shipped template and an empty user patch list.

| Command                                                        | Effect                                                                             |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `mini-harness web --no-open`                                   | Start Web without opening a browser                                                |
| `mini-harness headless --prompt "Summarize this workspace"`    | Run one Agent request                                                              |
| `mini-harness rescue --from-default-profile web --dump-config` | Replace the selected Profile with the Web template and print its effective Entries |
| `mini-harness rescue --patch ./extra.yml`                      | Apply a temporary patch for this launch                                            |
| `mini-harness rescue --dump-default-config`                    | Print bundled Entries without user, home or CLI patches                            |
| `mini-harness --dump-config-schema`                            | Print the patch list schema                                                        |

A custom Profile manifest can declare:

```json
{
  "name": "my-profile",
  "private": true,
  "type": "module",
  "miniHarness": {
    "profile": {
      "bundles": [
        "@catyugu/mini-harness/profiles/base.patch.yml",
        "@catyugu/mini-harness/profiles/web.patch.yml"
      ],
      "detached": true
    }
  }
}
```

A third-party npm bundle declares its patch file(s) under `miniHarness.bundle.patch` in its package manifest, either a string or an ordered array of strings. Bundle entries resolve from their declaring file. Shipped bundle references resolve from the running installation. Explicit local plugin paths resolve relative to the YAML declaring them.

`--from-default-profile` replaces the selected Profile directory, including its dependencies and user patches. Shared credentials and domain state outside the directory survive. The effective dump does not import plugins or apply native schema defaults. Detachment is a Profile manifest capability.

## Patch composition

Put launcher options (`--profile`, `--patch`, `--cwd`, `--detached`) before application arguments. The first unrecognized argument and everything after it belong verbatim to the selected Profile's application plugins. For example, `mini-harness web --detached --port 3838` uses the launcher's detached mode and the Web plugin's port option. Run `mini-harness web --help` or `mini-harness headless --help` for the corresponding application's options.

Patches apply in this order: the manifest's bundles, the selected Profile's `cordis.patch.yml`, the application home's `cordis.patch.yml`, then CLI `--patch` files in argument order. Each document is a top-level list.

```yaml
- id: subagents
  disabled: true
- insert:
    - id: greeting
      name: '@example/greeting'
      config:
        prefix: Hello
    - id: local-worker
      name: ./plugins/worker.mjs
    - id: indicator
      name: '@example/indicator'
- id: greeting
  name: '@example/greeting'
  config:
    prefix: Welcome
```

`insert` appends Entries at the root or inside the group identified by `id`. An override identifies an existing Entry by its unique ID. A supplied `name` must match the target's declared module specifier; a mismatch skips the patch. A supplied `config` replaces the whole previous value, not just its fields. Omit it to inherit, or use `config: {}` for native plugin defaults. Remove the local declaration or override to inherit the lower layer; disable an inherited Entry rather than inventing a removal marker.

| Entry field | Meaning                                                                |
| ----------- | ---------------------------------------------------------------------- |
| `id`        | Unique Entry identity; specify it explicitly for reliable addressing   |
| `name`      | Server Cordis plugin specifier                                         |
| `group`     | Treat `config` as child Entries                                        |
| `config`    | Native Cordis configuration                                            |
| `disabled`  | Keep the declaration without loading the Entry                         |
| `inject`    | Additional Cordis service dependencies                                 |
| `isolate`   | Mapping of service names to `true` (fresh slot) or a named shared slot |
| `intercept` | Cordis service interception options                                    |
| `required`  | Require the server Entry to be active                                  |

A group owns the lifetime of its child Entries.

```yaml
- insert:
    - id: examples
      name: cordis:group
      group: true
      isolate:
        exampleGreeting: true
      config:
        - id: greeting
          name: '@example/greeting'
- id: examples
  insert:
    - id: consumer
      name: '@example/consumer'
      inject: [exampleGreeting]
- id: greeting
  config:
    prefix: Hello
```

Trusted local YAML also supports the DSH `!!js` scalar tag. The loader evaluates expressions in the plugin's context; do not put untrusted values in expressions. HTTP settings accept data only.

See [Scoped providers](scoped-providers.md) for resource-bound groups and [Plugin SDK](plugins.md) for Client exports.

## Install and update packages

Stop the instance and use npm through the Profile's package environment. Add an installed module using an insert patch, or add a bundle package to the manifest.

```sh
mini-harness stop
mini-harness plugin --profile rescue add @example/greeting
```

The package command accepts update, remove, local directories, tarballs and standard npm options. Lifecycle scripts are disabled by default. Set `--ignore-scripts=false` to opt in. Remove declarations before uninstalling dependencies.

## Live configuration

The Profile reconciles candidate patches before atomically writing its user patch document. It edits the effective key's owning user declaration, or adds an override for an inherited declaration. Unrelated declarations, comments and expressions are preserved. YAML aliases are read as values: editing one declaration detaches it from shared anchors, without modifying other declarations. A failed candidate retains the prior runtime and file. An ordinary edit writes only the selected Profile layer. A configuration schema may select the explicit `home` target for shared preferences such as Locale. CLI layers are never written. A conflicting higher-priority override rejects either target. Versioned editors distinguish evaluated values, inherited source and authored overrides; the version check occurs inside the same Loader transaction. Restore removes that target's override and preserves the inherited raw expressions. Manual file changes take effect on the next launch.

Native `internal/update` handlers can apply or reject a candidate. Otherwise Cordis restarts the affected activation and manages its dependent consumers.
