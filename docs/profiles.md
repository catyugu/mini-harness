# Profiles

English | [中文](profiles.zh.md)

A Profile is an independent pnpm project in `$MINI_HARNESS_HOME/profiles/<name>/` (default Home: `~/.mini-harness`). `package.json` owns dependencies and bundle order; `cordis.patch.yml` holds user patches. Plugins import the running host’s public exports without installing or linking another host. Other imports use native Node resolution. Use `import.meta.resolve` to locate a host export: Node 22.19’s `require.resolve` bypasses loader hooks.

## Select and inspect

Specify a name. A first start of `web` or `headless` creates its template and empty patch. Plain help and dumps do not initialize a Profile. Put launcher options before plugin options or use `--` to hand off explicitly. Help can import trusted modules for their CLI declarations; a configuration dump does not mount them or apply schema defaults.

| Command                                                        | Effect                                                                  |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `mini-harness web --dump-config`                               | Inspect composed declarations                                           |
| `mini-harness web --dump-default-config`                       | Inspect only bundles                                                    |
| `mini-harness --dump-config-schema`                            | Print the patch list schema                                             |
| `mini-harness rescue --from-default-profile web --dump-config` | **Replace** the named Profile with the Web template and show the result |
| `mini-harness rescue --patch ./extra.yml --no-open`            | Add a temporary layer for this launch                                   |

**Use an unused name for experiments.** `--from-default-profile` replaces the selected directory, including patches and installed dependencies, even with a dump. Shared credentials and domain data outside it survive. Multiple instances may share a Profile and Home. Stop all instances in that Home before replacing a template or managing plugin packages. Read-only inspection can run while they are active.

## Requirements and switches

The shipped `profiles/defaults/web.yml` and `profiles/defaults/headless.yml` both select `profiles/base.patch.yml`, then their own patch. A custom manifest can select a smaller policy:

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

- `bundles` lists ordered exports of patch resources. Entries resolve from their declaring bundle. Bare overlay modules use the selected Profile's environment; relative paths resolve from the declaring file. There is no second lookup on failure.
- `requires.services` demands root capabilities, not specific providers. `requires.entries` demands active Host IDs for behavior without a service. Replace a required provider in one transaction: disable it and enable a compatible alternative together. A missing requirement rejects startup or the candidate edit.
- `toggles` selects built-in IDs shown as switches in Settings. It neither authorizes changes nor marks a service optional. Omitting the list hides all built-in switches. Plugins always shows a switch for each external entry. The same validation applies to YAML and GUI changes. Manifest edits need a restart.

## Patch composition

Later layers take precedence: bundles, Profile patch, Home patch, then repeated `--patch` files in argument order. Each document is a list. This example assumes the referenced packages and local file are installed:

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

`insert` adds entries to the root or the group selected by `id`. A supplied `name` must match the existing module or the override is skipped. An explicit `config` replaces the previous value as a whole. Omission inherits; `config: {}` requests native defaults. Remove a local override to inherit again. To turn off an inherited entry such as Documentation, keep the declaration and disable it:

```yaml
- id: documentation
  disabled: true
```

`runtime: browser` selects a browser entry; its own configuration is public. Groups own children in their `config`. Use `inject` for additional dependencies, `isolate` for independent service slots and `intercept` for interception. See [scoped providers](scoped-providers.md) and [plugin packaging](plugins.md). Trusted local YAML permits `!!js`; HTTP settings accept data only.

## Installation and reload

With all Home instances stopped and pnpm on `PATH`, run `mini-harness rescue plugin add ./plugin.tgz`, `add link:./directory` or `add @scope/plugin`. Explicit relative paths start at your shell directory; install scripts are disabled by default. Built-in startup needs no pnpm. To publish a bundle, declare `"miniHarness": {"bundle": {"patch": "./cordis.patch.yml"}}` and publicly export that YAML file. See the [model provider](../examples/model-provider/README.md).

pnpm owns `dependencies` and `pnpm-lock.yaml`; the Profile owns `miniHarness.profile.bundles`. Successful installs append new valid bundles by direct dependency name (including aliases). Removal or loss of a bundle declaration drops that selection; other entries and direct YAML keep their order. Restore and re-add preserve disabled bundles. Invalid declarations leave the installation but never save a partial selection. For interrupted maintenance, see [Host recovery](../packages/app/host/README.md).

To migrate an old npm Profile once: stop the Home, back up the Profile and Home configuration, remove only the old host dependency from the manifest, and move the old lockfile and installed tree aside. Preserve patches, local plugin sources and bundle order. Copy the workspace settings from a fresh Profile, then run `mini-harness rescue plugin install` for your Profile. Migration is manual; existing workspace settings are not overwritten. Keep `packageImportMethod: clone-or-copy`: browser assets must not share hard links with the pnpm store or another Profile.

Saves to Profile, Home, bundle or CLI patch files trigger reconciliation. An invalid save leaves the last accepted graph running and the edited file untouched. Correct and save again. Unchanged entries retain their identity. An unhandled configuration update restarts the affected activation. Changing JavaScript, dependencies, manifest policy, launch arguments or shared browser libraries requires a restart; reload the page after import-map changes.

[Settings](../packages/settings/README.md) checks the Entry version in the Loader transaction and rechecks YAML revisions before writing the selected layer. It never writes a CLI layer. Higher overrides or conflicts reject the edit. This is not a cross-process lock. Browser activation and publication errors are reported separately from a committed Host change.
