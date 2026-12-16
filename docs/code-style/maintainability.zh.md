# 可维护实现

[English](maintainability.md) | 中文

选择能解决实际问题的最小契约。增加包装、缓存、模式、回退或依赖之前，先指出现有设计确实无法处理的场景。在同一次改动中删除旧实现及其调用方。

## 结构与依赖

使用 [Cordis](../cordis.zh.md) 服务、作用域和副作用，不另建注册表或生命周期管理器。基础设施不能按功能名分支。按职责组织内聚逻辑，不按任意行数或文件类别拆分。避免单函数碎片和无所不包的 `utils.ts`。只提炼真正共享的语义，不提炼偶然相似。模块求值只做声明；在激活阶段初始化，不使用模块级 `await`。

## 状态归属

每个可变事实只有一个所有者。其他模块读取快照或派生值。命令请求修改，查询不得改变数据源。默认值、单位、规范化和能力都在所属边界定义。草稿、持久定义和已接受值含义不同时要区分。

```ts
// Avoid: two independently mutable representations.
type WeakSelection = {
  selectedIds: string[];
  selectedCount: number;
};

// Prefer: store the fact once.
function selectedCount(selectedIds: readonly string[]) {
  return selectedIds.length;
}
```

任务结束、执行阶段、连接、输入限制和已查看结果标识是独立事实。由它们推导控件状态。日志遍历和分支重建交给[会话投影驱动](../../packages/session/sessions/README.zh.md)。各插件提供确定性归约器，不另建遍历缓存。取得对象并不代表它已就绪。显式等待就绪、受理或投递。

## 错误与异步工作

只恢复已知情况。保留原因，在负责的边界报告一次。不要在取消时返回成功的空结果。等待工作完成或将其绑定到所有者。复用取消信号。订阅已有事件而非轮询，并释放监听器。

```ts
// Avoid: failure becomes indistinguishable from a valid empty file.
const text = await readFile(path, 'utf8').catch(() => '');

// Prefer: recover only if absence is legitimate for this operation.
async function readOptional(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}
```

```ts
// Avoid: unowned work that may outlive plugin disposal.
void refresh();

// Prefer: register activation-owned work when it must be drained.
await ctx.fiber.run((signal) => refresh(signal));
```

## 可读性与审查

使用领域名称、单位和直接分支，不用多义标志或晦涩表达式。注释解释不变量、生命周期和取舍，不复述语句。修正所属契约，不为测试添加特殊分支。遵守[测试](testing.zh.md)与[导入](module-imports.zh.md)边界。

容器分配空间，控件管理自己的 DOM 和交互。使用弹性布局、网格和容器查询。从同一响应式状态推导 ARIA 和 CSS。功能控件留在所属功能包，使用稳定标识而非标签。参见[界面设计](ui-design.zh.md)。
