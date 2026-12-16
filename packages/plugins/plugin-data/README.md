# Plugin data

English | [中文](README.zh.md)

Import contracts from `@catyugu/mini-harness/plugin-data`. The base bundle loads `@catyugu/mini-harness/plugin-data/host` and supplies `harnessPluginData` and `harnessPluginSecrets`. Persistent scope and entry ID separate owners under `plugin-data/` in Home. Disabling an entry retains data. Forgetting a scope removes its data.

Private names begin with a lowercase letter and allow lowercase letters, digits and hyphens, up to 64 characters. Each secret is limited to 16 KiB of UTF-8. `harnessCredentials` serializes asynchronous changes to namespaced records in `.credentials.yaml`. Observers see accepted writes only. Use the service, not the private file format. Restrict Home to the owner on Windows; Unix uses owner-only access for the credential file.
