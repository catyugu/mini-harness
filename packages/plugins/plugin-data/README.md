# Plugin data

English | [中文](README.zh.md)

Import contracts from `@catyugu/mini-harness/plugin-data`. The base bundle loads `@catyugu/mini-harness/plugin-data/host` and supplies `harnessPluginData` and `harnessPluginSecrets`. Persistent scope and entry ID separate owners under `plugin-data/` in Home. Disabling an entry retains data. Forgetting a scope removes its data.

Private names begin with a lowercase letter and allow lowercase letters, digits and hyphens, up to 64 characters. Each secret is limited to 16 KiB of UTF-8. `harnessCredentials` serializes asynchronous changes to each namespaced record in `.credentials.yaml`. Observers see accepted writes only. Use the service, not the private file format. Restrict Home to the owner on Windows; Unix uses owner-only access for the credential file.

Instances and Profiles using the same Entry ID and scope share each named JSON value. A write replaces one value atomically; the next read sees it. A separate read followed by a write is not a transaction. Plugins needing a read-modify-write cycle on private files must synchronize it themselves. A credential refresh claims its key before invoking the callback. A second instance gets a conflict instead of spending the same rotating token. Other keys stay writable. The short document lease covers only rereading, checking for external edits and committing the merged YAML. Reads refresh from disk and a directory watcher invalidates provider status.
