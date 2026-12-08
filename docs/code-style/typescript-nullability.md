# TypeScript nullability and invariants

**Nullability must represent a legitimate domain state. The producer owns the invariant; consumers should be able to rely on it.**

| Rule                                            | Avoid                                                      | Prefer                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| Required internal data is non-null.             | `service?: Service` for a required dependency              | `service: Service`, guaranteed by injection                                |
| Resolve external uncertainty once.              | Defaults or validation repeated in consumers               | Validate `unknown` and resolve effective config at entry                   |
| Use absence only when meaningful.               | `T \| undefined` for incomplete initialization or a defect | Complete construction or explicit lifecycle stages                         |
| Encode state-dependent fields together.         | `running: boolean; run?: Run`                              | A discriminated union when variants carry different data or operations     |
| Distinguish lookup from required access.        | Repeated nullable lookups by ID                            | `find(id)` for optional lookup; required value or explicit error otherwise |
| Keep optional capability checks at composition. | `ctx.get('requiredService')?.execute()`                    | Required `inject` and direct service access                                |
| Do not conceal broken invariants.               | `runtime?.execute()`; `value ?? {}`                        | A non-null contract or one explicit invariant check                        |
| Do not confuse falsy values with absence.       | `timeout \|\| defaultTimeout`                              | `timeout ?? defaultTimeout` when omission is legal                         |
| Do not fabricate a stronger type.               | `value!`, `value as T`, or double assertions without proof | Narrow the type or fix the producer                                        |

## Effective configuration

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

## Property omission and empty values

- Use `field?: T` only when omitting the property has a meaning in the contract, such as an input override or a partial update.
- Use `field: T | undefined` for a fixed runtime structure whose value may be absent. Set it to `undefined` to clear it; do not delete the property.
- Use `field: T | null` for explicit emptiness when it must survive serialization.
- Never use `T | null | undefined`, `field?: T | null`, or `field?: T | undefined`. A contract must have at most one representation of absence. If distinct operations such as inherit and reset are necessary, name them explicitly or split the operations; do not encode them as two empty values.
- Do not mechanically satisfy `exactOptionalPropertyTypes` with repeated conditional spreads, property deletion, casts, or generic omission helpers. Fix the producer and its data contract; omit properties at the boundary only when omission is meaningful.

```ts
// Avoid: optional property used as mutable runtime state.
interface WeakVisit {
  pending?: Promise<void>;
}
delete visit.pending;

// Prefer: fixed shape with a clear empty value.
interface Visit {
  pending: Promise<void> | undefined;
}
visit.pending = undefined;
```

## State and resource contracts

Use a discriminated union when a variant establishes a different valid set of data or operations. Do not add optional `never` fields merely to let consumers access every member without narrowing. Independent values, such as cached data and a refresh error, belong in one fixed shape. Derive presentation state instead of recording redundant status fields.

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

These names illustrate distinct contracts; do not add both lookup methods without a consumer. Pass acquired resources directly while their lifetime is guaranteed.

## Absence and failure

| Type                       | Meaning                                          |
| -------------------------- | ------------------------------------------------ |
| `T`                        | Required value.                                  |
| `T \| undefined`           | A value is absent.                               |
| `T \| null`                | Explicit emptiness or clearing.                  |
| `T \| null \| undefined`   | Forbidden.                                       |
| `T[]`                      | Collection, possibly empty.                      |
| Exception or typed failure | Operation failure, following its error contract. |
| `unknown`                  | Data not yet validated.                          |

Do not use `undefined` interchangeably for cancellation, failed execution, missing resources, and unfinished initialization. Do not add a general result wrapper unless callers need to branch on failure types.

## Compiler checks

Keep `strict`, `exactOptionalPropertyTypes`, and `noUncheckedIndexedAccess` enabled in [tsconfig.json](../../tsconfig.json). Address diagnostics with better contracts, narrowing, iteration, or tuples rather than scattered fallbacks and assertions.

Repeated downstream null checks are a reason to reconsider the producer and its contract, not to propagate optionality further.
