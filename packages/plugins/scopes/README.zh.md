# Profile 作用域

[English](README.md) | 中文

`@catyugu/mini-harness/scopes` 按身份路由贡献，不授予权限。`createScopeKey` 创建不透明的 `ScopeKey`，资源所有者可以提供父级。`tagScope` 将它附着到 Cordis 管理的 Context 上。文件访问与命令执行仍须单独授权。

`rankScoped` 先按作用域由近及远，再按优先级从高到低排列可见祖先。`sameRank` 检测并列。`scopeTarget` 保留原有事件过滤器，纳入无作用域的监听器和目标祖先链上的监听器。`ScopedLayers` 在每个作用域内只允许一份同名贡献；如何组合可见层由消费者决定。

可选条目 `@catyugu/mini-harness/scopes/profile-scopes` 提供 `harnessProfileScopes`，在 Loader 事务内协调[持久分组](../../../docs/scoped-providers.zh.md)。领域所有者注册地址解析器，成员关系变化时调用 `changed`。运行时调用方等待 `resolve`，生命周期回调不得等待自身组合完成。`address` 提供祖先关系，`forget` 删除声明和私有数据。
