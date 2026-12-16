# 按作用域组合服务

[English](scoped-providers.md) | 中文

应用、工作区和会话条目共用 Cordis 契约。Profile 指定替代实现挂在哪里，[作用域服务](../packages/plugins/scopes/README.zh.md)绑定运行时身份，Include 管理持久地址。选择路由和隔离服务都不等于授权。

## 替换一个服务

在应用层替换时，要在同一事务中停用原提供方并启用新提供方。同一 Context 有两个提供方会发生冲突。若希望保留父级实现，可使用基础组合中的 `@catyugu/mini-harness/scopes/profile-scopes` 条目、真实资源 ID 和隔离分组：

```yaml
- id: core:profile-scopes
  group: true
  config:
    - id: workspace:0123456789abcdef0123456789abcdef
      name: cordis:group
      group: true
      isolate: { exampleGreeting: true }
      config:
        - id: workspace-greeting
          name: '@example/greeting'
```

继承从应用经过工作区和祖先会话到达当前会话。只有点名的服务会被遮蔽。隔离后若没有替代实现，服务保持不可用，直到取消隔离。兄弟作用域不受影响。分支的历史来源不决定所有权。详见 [Profile](profiles.zh.md)。

## 运行时解析

注入 `harnessProfileScopes`，等待目标资源就绪再读取服务。配置变化后重新解析，不缓存之前的 Context：

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ScopeAddress } from '@catyugu/mini-harness/cordis-include/profile';
import type { ModelChoice } from '@catyugu/mini-harness/llm';
import type { ModelCatalogPort } from '@catyugu/mini-harness/llm';

export async function resolveModel(
  ctx: Context,
  address: ScopeAddress,
  choice: ModelChoice,
  signal: AbortSignal,
) {
  const scope = await ctx.harnessProfileScopes.resolve(address, signal);
  const models: ModelCatalogPort | undefined = scope.get('harnessModels');
  if (!models) throw new Error('Model catalog is unavailable');
  return models.resolve(choice);
}
```

[跟进路由](../examples/task-notes/src/plugin.ts)展示了这种用法。运行时解析不能代替初始化依赖。每个领域注册一个命名空间解析器，返回不透明键和可选父级，并在成员关系改变时通知 `changed`。资源不存在时，分组不激活。卸载解析器会保留配置。删除资源时调用 `forget` 移除声明和私有数据。
