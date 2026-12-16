# TypeScript 可空性与不变量

[English](typescript-nullability.md) | 中文

**可空性必须表达真实业务语义，不表达实现中的不确定性。** 生产者建立不变量。使用者应能依赖它，而不必重复防御性检查。

## 生效配置

在边界校验 `unknown`。只解析一次默认值，保留合法的零值和假值。必需的注入服务不是可选的。不要用 `runtime?.execute()` 或 `value ?? {}` 掩盖初始化失败。

```ts
type Config = { timeoutMs: number };

// Avoid: every consumer resolves its own defaults.
function executeWithDefaults(input: Partial<Config>) {
  return run(input.timeoutMs ?? 30000);
}

// Prefer: resolve validated input once, at configuration assembly.
function resolveConfig(input: Partial<Config>): Config {
  return { timeoutMs: input.timeoutMs ?? 30000 };
}

function execute(config: Config) {
  return run(config.timeoutMs);
}
```

## 状态与资源

把可用性随真实状态变化的字段放在一起。不要为每个不确定因素添加变体或布尔值。

```ts
// Avoid: illegal field combinations are representable.
type WeakSession = {
  status: 'idle' | 'running';
  run?: Run;
  controller?: AbortController;
};

// Prefer: the state establishes the available data.
type Session = { status: 'idle' } | { status: 'running'; run: Run; controller: AbortController };

function stop(session: Session) {
  if (session.status === 'running') session.controller.abort();
}
```

```ts
// Avoid: repeated lookup of an already acquired resource.
declare function executeById(id: string): void;

// Prefer: acquire once at the owning boundary.
declare function findSession(id: string): Session | undefined;
declare function requireSession(id: string): Session;
declare function executeSession(session: Session): void;
```

这些示例展示不同契约，并不要求实现所有方法。在生命周期有保证时直接传递已取得的资源。

## 缺失与失败

`T` 表示必需值。合法省略用 `undefined`，显式清空用 `null`。只有省略和清空含义不同时才同时允许两者。空的 `T[]` 仍然是集合。不要用同一个缺失值表示取消、失败、查询未命中和初始化未完成。遵循操作自己的错误契约，不套通用结果包装。

在 [tsconfig.json](../../tsconfig.json) 中保留 `strict`、`exactOptionalPropertyTypes` 和 `noUncheckedIndexedAccess`。优先使用类型收窄、迭代、元组或更强的生产者契约，不使用缺乏依据的 `value!` 或 `value as T` 断言。
