# TypeScript nullability and invariants

**Nullability must represent a legitimate domain state. The producer owns the invariant; consumers should be able to rely on it.**

| Rule                                            | Avoid                                                      | Prefer                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| Required internal data is non-null.             | `service: Service \| undefined` for a required dependency  | `service: Service`, guaranteed by injection                                |
| Resolve external uncertainty once.              | Defaults or validation repeated in consumers               | Validate `unknown` and resolve effective config at entry                   |
| Use absence only when meaningful.               | `T \| undefined` for incomplete initialization or a defect | Complete construction or explicit lifecycle stages                         |
| Encode state-dependent fields together.         | `running: boolean; run: Run \| undefined`                  | A discriminated union of idle and running states                           |
| Distinguish lookup from required access.        | Repeated nullable lookups by ID                            | `find(id)` for optional lookup; required value or explicit error otherwise |
| Keep optional capability checks at composition. | `ctx.get('requiredService')?.execute()`                    | Required `inject` and direct service access                                |
| Do not conceal broken invariants.               | `runtime?.execute()`; `value ?? {}`                        | A non-null contract or one explicit invariant check                        |
| Do not confuse falsy values with absence.       | `timeout \|\| defaultTimeout`                              | `timeout ?? defaultTimeout` when omission is legal                         |
| Do not fabricate a stronger type.               | `value!`, `value as T`, or double assertions without proof | Narrow the type or fix the producer                                        |

## Effective configuration

```ts
type Config = { timeoutMs: number };
interface ConfigInput {
  timeoutMs?: number;
}

// Avoid: every consumer resolves its own defaults.
function executeWithDefaults(input: ConfigInput) {
  return run(input.timeoutMs ?? 30000);
}

// Prefer: resolve validated input once, at configuration assembly.
function resolveConfig(input: ConfigInput): Config {
  return { timeoutMs: input.timeoutMs ?? 30000 };
}

function execute(config: Config) {
  return run(config.timeoutMs);
}
```

## State and resource contracts

```ts
// Avoid: illegal field combinations are representable.
type WeakSession = {
  status: 'idle' | 'running';
  run: Run | undefined;
  controller: AbortController | undefined;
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

## Absence contracts

Use `T` when a value must exist. Use `interface` for contracts and input objects, and object `type` aliases for data records and state. Function parameters and interface members follow the same absence convention: use `param?: T` or `field?: T` when they may be absent. Use a default parameter when the function owns its default. For data members in object types and stored class fields, use `field: T | undefined` instead of `?`. Never combine `?` and an explicit `undefined` in the declared type, including through aliases.

Use `null` only when it represents a distinct domain value. Allow `param?: T | null`, optional interface members `field?: T | null`, and data members `field: T | null | undefined` if and only if absence, null and a concrete value have distinct, necessary domain semantics. Otherwise use one absence representation.

```ts
// Omission selects the current branch; null selects empty history.
declare function branch(leafId?: string | null): SessionEntry[];

// Omission inherits the previous choice; null clears it.
interface HistorySelection {
  leafId?: string | null;
}

// Undefined means history is unavailable; null means it is empty.
type HistoryPosition = { leafId: string | null | undefined };
```

Do not introduce overloads, argument-count dispatch, wrapper objects, or sentinel values merely to avoid a legitimate three-state contract. Prefer the simplest contract that preserves domain semantics.

Resolve defaults, inheritance and external uncertainty at the owning boundary. Do not propagate unresolved input into effective state. Persisted records and drafts are data, not input interfaces. Keep the same domain state representation across internal layers; translate only at external boundaries. Do not conditionally spread, add or delete properties merely to satisfy a nullable type. JSON serialization omits undefined-valued properties; normalize at the read boundary when the data contract requires a complete shape. Implement inheritance by selecting field values, not by spreading sparse objects.

```ts
// Avoid: property presence determines inheritance.
const options = { ...previous, ...overrides };
const record = { ...(options.model !== undefined && { model: options.model }) };

// Prefer: undefined inherits, while null retains its own meaning.
const { model = previous.model, thinkingLevel = previous.thinkingLevel } = overrides;
const record = { model, thinkingLevel };
```

Use empty collections for empty collections, `unknown` for unvalidated input, and the established error contract for failures.

Do not use `undefined` interchangeably for cancellation, failed execution, missing resources, and unfinished initialization. Do not add a general result wrapper unless callers need to branch on failure types.

## Compiler checks

Keep `strict` enabled. The recommended target also includes `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`; actual options live in [tsconfig.json](../../tsconfig.json). Address diagnostics with better contracts, narrowing, iteration, or tuples rather than scattered fallbacks and assertions.

Do not use optional chaining, nullish defaults or repeated presence checks on values whose established internal contract is non-null. Validate external input at its boundary; do not repeat that validation in trusted consumers.
