# config-schema

[English](README.md) | 中文

定义插件配置并投影公开字段。可读性、可编辑性和允许的配置层来自同一 schema；实际权限在写入时检查。

Schema 校验会指出字段名和数组下标，不会回显提交的值或请求头名称。

- Node 与浏览器：`@catyugu/mini-harness/config-schema` (`defineConfig`, `publicConfigSchema`, `schemaDiagnostics`)。
