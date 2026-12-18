# 插件身份与管理

[English](README.md) | 中文

同一模块可以声明多个条目。贡献对谁可见、条目数据保留多久，以及管理页是否启用，彼此独立。

| 子包                                          | 职责                                         |
| --------------------------------------------- | -------------------------------------------- |
| [scopes](scopes/README.zh.md)                 | 按资源身份及其祖先关系路由贡献，不负责授权。 |
| [plugin-data](plugin-data/README.zh.md)       | 按持久化作用域和条目 ID 隔离存储及凭据。     |
| [plugin-manager](plugin-manager/README.zh.md) | 提供可选的 Web 管理页、插件开关和诊断信息。  |

可单独替换 [Profile 作用域绑定](profile-scopes/README.zh.md)；[Home 语言偏好](../client/locale/README.zh.md)不依赖浏览器视图。

- [config-schema](config-schema/README.zh.md): 声明并投影公开配置字段.
