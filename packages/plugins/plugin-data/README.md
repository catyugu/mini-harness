# Plugin data

Import `@catyugu/mini-harness/plugin-data` for the data and secret service contracts.

The base bundle loads [`@catyugu/mini-harness/plugin-data/host`](src/data.ts), which provides `harnessPluginData` and `harnessPluginSecrets`. Data is namespaced by Entry ID and persistent scope under `plugin-data/` in the application home. Secrets are namespaced records in the single `.credentials.yaml` document. Secret writes and removals are asynchronous and serialized by `harnessCredentials` (`CredentialPort`); observers see only accepted writes. The local YAML document is private to this implementation. Disabling an Entry retains its data. Forgetting a scope removes its data. Private names must start with a lowercase letter and may contain lowercase letters, digits and hyphens, up to 64 characters. Secret values are limited to 16 KiB of UTF-8 and stored in the owner-only credential document on Unix. On Windows, restrict access to the application home with filesystem permissions.
