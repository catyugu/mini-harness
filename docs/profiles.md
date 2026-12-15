# Profiles

A Profile is a private npm project under `$MINI_HARNESS_HOME/profiles/<name>/` (default home: `~/.mini-harness`). Its `package.json` selects ordered bundles, and `cordis.patch.yml` contains the user's Cordis patches. The manifest and lockfile also manage npm dependencies. The launcher declares its actual installation as a local npm dependency of the Profile and links that same installation in the Profile and Home module environments. This preserves one native Cordis module identity, including for local and npm-installed plugins. Modules outside these environments must resolve their own ordinary peer dependencies to the same installation.

## Select and inspect

The launcher requires an explicit Profile name to start. With no arguments, it prints launcher help. The first launch of `web` or `headless` creates a manifest from the shipped template and an empty user patch list. Help and declaration dumps inspect the composition without creating or modifying Home or Profile directories, including while another instance is running. An unknown custom Profile must be initialized explicitly.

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
      "requires": {
        "services": ["harnessWeb"],
        "entries": []
      },
      "toggles": ["subagents"]
    }
  }
}
```

The `bundles` array contains ordinary module specifiers resolving to YAML patch resources, in composition order. Third-party packages export these resources using standard `package.json` exports, for example `"./patch": "./provider.patch.yml"`. Bundle entries resolve from the declaring bundle's environment, preserving its installed dependencies. Bare module names selected in the Profile, Home or CLI overlay resolve from the selected Profile's npm environment. Explicit relative plugin paths always resolve from their declaring file. There is no lookup in a second environment after resolution fails.

`--from-default-profile` replaces the selected Profile directory, including its dependencies and user patches. Shared credentials and domain state outside the directory survive. The candidate is inspected before replacement; invalid startup arguments do not destroy the existing Profile. Direct module paths must not refer to the old Profile, even when a symbolic link points outside it. Arbitrary transitive imports and activation behavior cannot be guaranteed by preflight. The effective dump does not import plugins or apply native schema defaults. Replacement itself is a write operation and requires exclusive Home ownership.

## Requirements and switches

`requires.services` lists Cordis services that must be available in the root Context; any compatible provider can satisfy a requirement. `requires.entries` lists root Host Entry IDs that must be active for essential behavior without a service contract. The Profile checks these requirements after startup and on each candidate configuration transaction. Actual activation failures also reject the transaction. Disabled or pending non-required entries do not by themselves prevent startup. Replace a required provider by enabling its replacement and disabling the old provider in one patch transaction. Missing requirements mean no additional composition constraints.

`miniHarness.profile.toggles` in the Profile's `package.json` independently lists declaration IDs exposed as switches in the GUI. It is a presentation policy, not authorization or a declaration that a plugin is dispensable. An omitted list exposes no switches. Built-in entries are listed in Settings → Built-in plugins; the Plugins page lists configurable built-ins and all external entries. Built-in switches appear only in Settings, external switches only in Plugins. The same transaction checks apply to GUI and YAML edits. Changes to manifest policy require a restart.

## Patch composition

Put launcher options (`--cwd`, `--patch`, `--from-default-profile`) after the Profile name and before plugin options. For example, `mini-harness web --cwd ./project --detached --port 3838`. Use `--` to explicitly end launcher options. The launcher composes one grammar from the declarative CLI exports of selected Host modules, validates it before mutation and revalidates under the Home lock. The runtime receives only the immutable parsed values. Browser entries and statically disabled subtrees are skipped. Only intrinsic group children are discovered; custom group children are opaque, and dynamic disabled expressions are not evaluated during inspection. A dynamically disabled plugin may have no active consumer for a syntactically valid option. Profile help imports these trusted modules without activating plugins. Top-level definitions, schemas and CLI metadata must not acquire resources, write files, connect, start timers or install process handlers; those belong to plugin activation. If an import needs a dependency or runtime link, prepare the Profile with its `plugin` command before launch. New CLI declarations or options take effect only at the next launch. Run `mini-harness web --help` or `mini-harness headless --help` for the selected grammar.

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
      name: '@example/indicator/frontend/browser'
      runtime: browser
- id: greeting
  name: '@example/greeting'
  config:
    prefix: Welcome
```

`insert` appends Entries at the root or inside the group identified by `id`. An override identifies an existing Entry by its unique ID. A supplied `name` must match the target's declared module specifier; a mismatch skips the patch. A supplied `config` replaces the whole previous value, not just its fields. Omit it to inherit, or use `config: {}` for native plugin defaults. Remove the local declaration or override to inherit the lower layer; disable an inherited Entry rather than inventing a removal marker.

| Entry field | Meaning                                                                |
| ----------- | ---------------------------------------------------------------------- |
| `id`        | Unique Entry identity; specify it explicitly for reliable addressing   |
| `name`      | Cordis plugin module specifier                                         |
| `runtime`   | `host` by default, or `browser` for a browser Entry                    |
| `group`     | Treat `config` as child Entries                                        |
| `config`    | Native Cordis configuration                                            |
| `disabled`  | Keep the declaration without loading the Entry                         |
| `inject`    | Additional Cordis service dependencies                                 |
| `isolate`   | Mapping of service names to `true` (fresh slot) or a named shared slot |
| `intercept` | Cordis service interception options                                    |

Web Entries are activated in the browser. Their `config` is public data passed to the browser plugin itself. Use the plugin’s native injection declaration for its dependencies. Groups and local JavaScript expressions apply to Host Entries. A Web Entry inside a Host group is selected while that group is active.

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

See [Scoped providers](scoped-providers.md) for resource-bound groups and [Plugin packaging](plugins.md) for Client exports.

## Install and update packages

Stop the instance and use npm through the Profile's package environment. Add an installed module using an insert patch, or add a bundle package to the manifest.

```sh
mini-harness stop
mini-harness rescue plugin add @example/greeting
```

The package command accepts update, remove, local directories, tarballs and standard npm options. Lifecycle scripts are disabled by default. Set `--ignore-scripts=false` to opt in. Remove declarations before uninstalling dependencies.

## Live configuration

The Profile validates candidate declarations and reconciles Host Entries before atomically writing its user patch document. It edits the effective key's owning user declaration, or adds an override for an inherited declaration. Unrelated declarations, comments and expressions are preserved. YAML aliases are read as values: editing one declaration detaches it from shared anchors, without modifying other declarations. A validation or Host reconciliation failure retains the prior Host composition and file. An ordinary edit writes only the selected Profile layer. A configuration schema may select the explicit `home` target for shared preferences such as Locale. CLI layers are never written. A conflicting higher-priority override rejects either target. Versioned editors distinguish evaluated values, inherited source and authored overrides; the version check occurs inside the same Loader transaction. Restore removes that target's override and preserves the inherited raw expressions. Immediately before writing, the editor checks the source YAML revisions again and rejects a detected concurrent change rather than overwriting it. Independent processes do not share the Loader queue: this check and atomic replacement are not a cross-process compare-and-swap.

Manual saves to the selected Profile patch, optional Home patch (including creation and deletion), resolved bundle YAML and explicit CLI overlays automatically reconcile the running Host. Saves made close together are coalesced. Unchanged declarations retain their activations, and rejected candidates leave the last accepted Host composition in place. The Host logs the error without modifying the externally authored YAML; correcting the file allows the next save to recover. Runtime configuration queries and public configuration mirrors read the accepted declarations and their source layers, not an unaccepted file. Editors still validate against fresh sources at save time. Reload does not re-import changed JavaScript modules, install or uninstall dependencies, change the Profile package manifest, or change launch arguments. Those operations still require a restart.

After a commit, the Web App resolves and publishes selected browser modules. Each connected browser owns its own activation, dependency waiting and failures. The Catalog reports enabled non-Host Entries as declared. Publication and activation failures are reported independently of the accepted Profile change and can be resolved in a later edit.

Native `internal/update` handlers can apply or reject a candidate. Otherwise Cordis restarts the affected activation and manages its dependent consumers.
