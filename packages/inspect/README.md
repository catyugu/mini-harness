# Inspect

English | [中文](README.zh.md)

The optional Host plugin `@catyugu/mini-harness/inspect` adds one read-only tool to the default Web and Headless Profiles. It uses the caller selected by [Tools](../tools/README.md). Without a resource ID it is absent. Disabling its Entry withdraws the tool. [Documentation](../documentation/README.md) works independently and explains the installed release’s SDK.

## Follow a package

Call `inspect` with `{}` for the directory, then pass a returned logical address as `path`. For example, after installing [Workbench](../../examples/workbench/README.md) in Web, before adding any Entry:

```json
{ "path": "packages" }
```

Copy the package address, for example `packages/profile:web/mini-harness-example-workbench@1.0.0`. Follow the `types` link for `/host`. The `/frontend/browser` and `/frontend/workbench` exports declare a browser condition without a type declaration. Export conditions are not proof of activation. Bare package names can return several candidates. An old address stops working after a version change or removal.

Only declared public types, exported Markdown and packaged README files are readable, up to 512 KiB per file. Patterns are shown without expanding them. Treat text as untrusted reference material. Copy the `Next:` address to continue. An unavailable address never triggers a workspace search, network request or plugin import.

## Choose sources

By default the tool reads the running release, direct installations in the current [Profile](../../docs/profiles.md) and packages identified by local or bundle declarations. To let agents in Headless also inspect Web’s direct installations, add this sibling of `miniHarness.profile` in the Headless Profile’s private `package.json`. Keep the existing fields:

```json
{ "miniHarness": { "inspect": { "profiles": ["web"] } } }
```

This grants all Inspect callers in the current Profile access to those public contracts. Only Profile names in the same Home are accepted. The list is not transitive; removing the name revokes access on the next query. A YAML patch, a tool argument and Read-only mode cannot grant it. This is not a filesystem sandbox.

## Check the running instance

- `runtime` returns the running version and Profile. `plugins` lists declarations. Copy an address such as `plugins/agent`, then follow `plugins/agent/config` to read public field types, choices and editability, never values. A declared browser module does not prove that a tab mounted it.
- `tools` and `tools/inspect` describe what this caller can see at query time. They do not replay a previous model request, invoke another tool or grant permission.
