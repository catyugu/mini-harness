# TypeScript nullability and invariants

English | [中文](typescript-nullability.zh.md)

**Nullability represents a legitimate domain state, not implementation uncertainty.** The producer establishes the invariant. Consumers should rely on it rather than repeating defensive checks.

## Effective configuration

Validate `unknown` at the boundary. Resolve defaults once, preserving legitimate zero or false values. A required injected service is not optional. Do not conceal failed initialization with `runtime?.execute()` or `value ?? {}`.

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

## State and resources

Group fields whose availability follows a real state transition. Do not add a variant or a boolean for every uncertainty.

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

These are distinct contracts, not a requirement to implement every method. Pass an acquired resource while its lifetime is guaranteed.

## Absence and failure

`T` is required. Use `undefined` for legitimate omission and `null` for explicit clearing. Allow both only when omission and clearing differ. An empty `T[]` is a collection. Do not collapse cancellation, failure, lookup misses and unfinished initialization into the same absent value. Follow the operation's error contract without a universal result wrapper.

Keep `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` in [tsconfig.json](../../tsconfig.json). Prefer narrowing, iteration, tuples or a stronger producer contract to unsupported `value!` or `value as T` assertions.
