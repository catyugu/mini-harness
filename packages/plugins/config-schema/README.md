# config-schema

English | [中文](README.zh.md)

Defines plugin configuration and projects its public fields. Readability, editability and permitted layers come from the same schema; permission is checked when writing.

Schema validation reports field names and array indices without echoing submitted values or header names.

- Node and Browser: `@catyugu/mini-harness/config-schema` (`defineConfig`, `publicConfigSchema`, `schemaDiagnostics`).
