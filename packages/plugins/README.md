# Plugin identities and management

English | [中文](README.zh.md)

One module can have multiple Entries. A contribution’s visibility, the lifetime of an Entry’s data and the management page are independent.

| Package                              | Responsibility                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| [scopes](scopes/README.md)           | Routes contributions by resource identity and ancestry, not by authorization. |
| [plugin-data](plugin-data/README.md) | Separates storage and secrets by persistent scope and Entry ID.               |
| [plugins](plugins/README.md)         | Provides the optional Web management page, switches and diagnostics.          |

[Profile scope binding](profile-scopes/README.md) is independently replaceable. The [Home language preference](locale-preference/README.md) is independent of browser rendering.

- [plugin-config](plugin-config/README.md): Define and project public configuration schema fields.
